/**
 * Превью правки №2 (этап высоты): при вертикальном объединении высота
 * общей строки = СУММА высот объединённых — даже если видимого контента
 * меньше. Два кейса:
 *   A) «Tg» + пустая (обе в полную длину): сумма 1+1 = 2 строки рамки,
 *      видимый контент — одна строка (вторая пустая);
 *   B) «Разминка…» (½ ширины, переносится на 2 строки) + «Tg» (½ ширины):
 *      сумма 2+1 = 3 строки рамки.
 *
 * ДО  — настоящий пайплайн (текущий рендер корректен для исходных строк).
 * ПОСЛЕ — рамка из настоящего плана (x/ширина/доля), высота и строки —
 * целевые (локальный \n-aware перенос; сумма высот членов считается по
 * их собственному переносу). После правок №1+№2 фактический рендер
 * сравняется с этим превью.
 *
 * Сборка gen/ — см. design-preview/merge-newline/preview.mjs.
 * Запуск:  node design-preview/merge-height/preview.mjs <genDir>
 * PNG:     rsvg-convert -o merge.png merge.svg
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const genDir = resolve(process.argv[2] ?? '.');

const { mergeTextLines } = await import(
  new URL(`file://${genDir}/domain/tabulature/model.js`).href
);
const { layoutNotebook } = await import(
  new URL(`file://${genDir}/domain/layout-engine/index.js`).href
);
const { buildNotebookDrawPlan, layoutTargetWidthChars } = await import(
  new URL(`file://${genDir}/infrastructure/rendering/plan.js`).href
);
const { theme } = await import(new URL(`file://${genDir}/infrastructure/rendering/theme.js`).href);

const WIDTH_PX = 800;
const ADVANCE_PX = 9.6;
const measurer = { measureTextWidthPx: (t) => t.length * 9.4 };

const planOf = (nb) => {
  const widthChars = layoutTargetWidthChars(WIDTH_PX, ADVANCE_PX, theme);
  const layout = layoutNotebook(nb, { widthChars });
  return buildNotebookDrawPlan(nb, layout, {
    theme,
    advancePx: ADVANCE_PX,
    widthPx: WIDTH_PX,
    measurer,
  });
};

// ---------- целевой \n-aware перенос (правка №1) ----------

const wrapNewline = (text, areaWidthPx) =>
  text.split('\n').flatMap((paragraph) => {
    const words = paragraph.split(/\s+/).filter((w) => w.length > 0);
    if (words.length === 0) return [''];
    const rows = [];
    let current = '';
    for (const word of words) {
      const candidate = current.length === 0 ? word : `${current} ${word}`;
      if (measurer.measureTextWidthPx(candidate) <= areaWidthPx) {
        current = candidate;
        continue;
      }
      if (current.length > 0) rows.push(current);
      current = word;
    }
    if (current.length > 0) rows.push(current);
    return rows;
  });

// ---------- кейсы ----------

const band = (id, memberId, text, length) => ({
  kind: 'text-band',
  id,
  lines: [{ kind: 'text', id: memberId, text, ...(length === undefined ? {} : { length }) }],
});

const cases = [
  {
    name: 'A',
    beforeTitle: 'ДО — «Tg» и пустая строка (обе в полную длину, по 1 строке высотой)',
    afterTitle: 'ПОСЛЕ — рамка высотой 1+1 = 2 строки, видимый контент — ОДНА строка',
    nb: {
      version: 1,
      id: 'merge-height-a',
      name: 'A',
      albumId: null,
      lines: [band('b1', 'l1', 'Tg'), band('b2', 'l2', '')],
    },
    ids: ['l1', 'l2'],
  },
  {
    name: 'B',
    beforeTitle: 'ДО — «Разминка…» (½ ширины, перенос на 2 строки) и «Tg» (½ ширины)',
    afterTitle: 'ПОСЛЕ — рамка высотой 2+1 = 3 строки',
    nb: {
      version: 1,
      id: 'merge-height-b',
      name: 'B',
      albumId: null,
      lines: [
        band('b1', 'l1', 'Разминка: играем медленно, следи за ровностью тона', 0.5),
        band('b2', 'l2', 'Tg', 0.5),
      ],
    },
    ids: ['l1', 'l2'],
  },
];

// ---------- метрики строки (из настоящего плана) ----------

const probe = planOf(cases[0].nb);
const padPx = theme.rowFrame.padPx;
const singleFrame = probe.primitives.find((p) => p.kind === 'rowBandFrame');
const rowHeightPx = singleFrame.heightPx - 2 * padPx;
const bandWidthPx = singleFrame.widthPx; // полоса-одиночка без поля длины = вся ширина полосы

// ---------- сборка секций ----------

const INK = '#2b2620';
const MUTED = '#8a8577';
const ACCENT = '#2b6cb0';
const S = 1.4;
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const drawReal = (plan) =>
  plan.primitives
    .map((p) => {
      if (p.kind === 'rowBandFrame') {
        return (
          `<rect x="${p.xPx.toFixed(1)}" y="${p.yPx.toFixed(1)}" width="${p.widthPx.toFixed(1)}" height="${p.heightPx.toFixed(1)}" ` +
          `fill="none" rx="${theme.rowFrame.radiusPx}" stroke="${MUTED}" stroke-width="1" stroke-dasharray="4 4"/>`
        );
      }
      if (p.kind === 'textRow' && p.text.length > 0) {
        return (
          `<text x="${p.xPx.toFixed(1)}" y="${(p.yPx + 14).toFixed(1)}" ` +
          `font-family="Roboto, sans-serif" font-size="18" fill="${INK}">${esc(p.text)}</text>`
        );
      }
      return '';
    })
    .join('\n');

const sections = [];
let y = 24;
const consoleReport = [];

for (const c of cases) {
  const merged = mergeTextLines(c.nb, c.ids);
  if (!merged.ok) {
    console.error(`mergeTextLines (${c.name}) отказал:`, merged.error);
    process.exit(1);
  }
  const member = merged.value.lines[0].lines[0];
  const planBefore = planOf(c.nb);
  const planAfter = planOf(merged.value); // текущий рендер: для рамки (x/ширина/доля)
  const frame = planAfter.primitives.find((p) => p.kind === 'rowBandFrame');

  const targetRows = wrapNewline(member.text, frame.widthPx - 2 * padPx);
  // Сумма высот членов — по их собственному целевому переносу.
  const memberRows = c.ids.map((id) => {
    const m = c.nb.lines.flatMap((b) => b.lines).find((l) => l.id === id);
    const memberWidthPx = (m.length ?? 1) * bandWidthPx;
    return wrapNewline(m.text, memberWidthPx - 2 * padPx).length;
  });
  const sumRows = memberRows.reduce((a, b) => a + b, 0);
  const targetHeightPx = sumRows * rowHeightPx + 2 * padPx;

  consoleReport.push(
    `${c.name}: текст «${member.text.replace('\n', '\\n')}»; члены ${memberRows.join('+')}=${sumRows} строк; ` +
      `рамка x [${frame.xPx.toFixed(0)}..${(frame.xPx + frame.widthPx).toFixed(0)}], высота ${targetHeightPx.toFixed(0)}px ` +
      `(видимых строк контента: ${targetRows.length})`,
  );

  const titleH = 28;
  const hb = planBefore.heightPx;
  sections.push(
    `<text x="16" y="${(y + 20).toFixed(1)}" font-family="Roboto, sans-serif" font-size="15" fill="#333">${esc(c.beforeTitle)}</text>\n` +
      `<g transform="translate(0,${(y + titleH).toFixed(1)})"><rect x="0" y="0" width="${WIDTH_PX}" height="${hb.toFixed(1)}" fill="#f6f2e8"/>${drawReal(planBefore)}</g>`,
  );
  y += titleH + hb + 14;
  sections.push(
    `<text x="16" y="${(y + 20).toFixed(1)}" font-family="Roboto, sans-serif" font-size="15" fill="#333">${esc(c.afterTitle)}</text>\n` +
      `<g transform="translate(0,${(y + titleH).toFixed(1)})"><rect x="0" y="0" width="${WIDTH_PX}" height="${targetHeightPx.toFixed(1)}" fill="#f6f2e8"/>` +
      `<rect x="${frame.xPx.toFixed(1)}" y="${frame.yPx.toFixed(1)}" width="${frame.widthPx.toFixed(1)}" height="${targetHeightPx.toFixed(1)}" ` +
      `fill="none" rx="${theme.rowFrame.radiusPx}" stroke="${MUTED}" stroke-width="1" stroke-dasharray="4 4"/>` +
      targetRows
        .map((rowText, i) => {
          const rowTopPx = frame.yPx + padPx + i * rowHeightPx;
          const rowWidthPx = measurer.measureTextWidthPx(rowText);
          const rowXPx = frame.xPx + Math.max(0, (frame.widthPx - rowWidthPx) / 2);
          return rowText.length === 0
            ? ''
            : `<text x="${rowXPx.toFixed(1)}" y="${(rowTopPx + 14).toFixed(1)}" font-family="Roboto, sans-serif" font-size="18" fill="${INK}">${esc(rowText)}</text>`;
        })
        .join('') +
      `</g>`,
  );
  y += titleH + targetHeightPx + 44;
}

const noteY = y + 4;
const totalH = noteY + 58;
const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH_PX * S} ${(totalH * S).toFixed(0)}" ` +
  `width="${WIDTH_PX * S}" height="${(totalH * S).toFixed(0)}">\n` +
  `<rect width="100%" height="100%" fill="#faf8f3"/>\n<g transform="scale(${S})">\n` +
  sections.join('\n') +
  `\n<text x="16" y="${noteY.toFixed(1)}" font-size="12" fill="${ACCENT}">` +
  `правка №2: высота объединённой = СУММА высот членов — даже если контента меньше</text>\n` +
  `<text x="16" y="${(noteY + 20).toFixed(1)}" font-size="12" fill="${ACCENT}">` +
  `сумма хранится в модели как минимум: последующие правки текста рамку не сожмут</text>\n</g></svg>\n`;

const outDir = resolve(import.meta.dirname);
writeFileSync(`${outDir}/merge.svg`, svg);
console.log('Отчёт:');
for (const line of consoleReport) console.log('  ' + line);
console.log(`\nSVG → ${outDir}/merge.svg  (${WIDTH_PX * S}x${(totalH * S).toFixed(0)})`);
