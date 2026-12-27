/**
 * Превью правки №3 (этап удаления): удаление члена пары НЕ двигает соседа —
 * правая строка при удалении левой остаётся на своём месте, слева зазор
 * («таблица сохраняется»).
 *
 * Три состояния:
 *   ДО       — полоса из пары ½+½ («Проверь звучание» слева, «Tg» справа);
 *   СЕГОДНЯ  — удаление левой: сосед пакуется влево (текущее поведение,
 *              настоящий пайплайн);
 *   ЦЕЛЬ     — сосед остаётся на правой половине, слева зазор (правка №3:
 *              у выжившего хранится офсет; рамка — целевая геометрия).
 *
 * Сборка gen/ — см. design-preview/merge-newline/preview.mjs.
 * Запуск:  node design-preview/delete-keeps-place/preview.mjs <genDir>
 * PNG:     rsvg-convert -o merge.png merge.svg
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const genDir = resolve(process.argv[2] ?? '.');

const { deleteLines } = await import(new URL(`file://${genDir}/domain/tabulature/model.js`).href);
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

// ---------- фикстура «ДО»: полоса из пары ½+½ ----------

const nbBefore = {
  version: 1,
  id: 'delete-keeps-place-preview',
  name: 'Превью удаления без сдвига',
  albumId: null,
  lines: [
    {
      kind: 'text-band',
      id: 'b1',
      lines: [
        { kind: 'text', id: 'l1', text: 'Проверь звучание', length: 0.5 },
        { kind: 'text', id: 'l2', text: 'Tg', length: 0.5 },
      ],
    },
  ],
};

const nbAfter = deleteLines(nbBefore, ['l1']); // удаляем ЛЕВУЮ
if (!nbAfter.ok) {
  console.error('deleteLines отказал:', nbAfter.error);
  process.exit(1);
}
const survivor = nbAfter.value.lines[0].lines[0];
console.log(
  `deleteLines: остался ${survivor.id}, текст ${JSON.stringify(survivor.text)}, ` +
    `длина ${survivor.length ?? 'нет поля'}; офсет в модели СЕГОДНЯ: ${JSON.stringify(survivor.offset ?? null)} (поля нет)`,
);

const planBefore = planOf(nbBefore);
const planToday = planOf(nbAfter.value); // текущее поведение: сосед съезжает влево

const framesBefore = planBefore.primitives
  .filter((p) => p.kind === 'rowBandFrame')
  .sort((a, b) => a.xPx - b.xPx);
const frameToday = planToday.primitives.find((p) => p.kind === 'rowBandFrame');
const padPx = theme.rowFrame.padPx;
const halfWidth = framesBefore[0].widthPx; // ширина члена ½
const bandLeft = framesBefore[0].xPx; // левый край полосы (оси)
console.log(
  `ДО: рамки x [${framesBefore[0].xPx.toFixed(0)}..${(framesBefore[0].xPx + framesBefore[0].widthPx).toFixed(0)}] и ` +
    `[${framesBefore[1].xPx.toFixed(0)}..${(framesBefore[1].xPx + framesBefore[1].widthPx).toFixed(0)}]`,
);
console.log(
  `СЕГОДНЯ: выживший x [${frameToday.xPx.toFixed(0)}..${(frameToday.xPx + frameToday.widthPx).toFixed(0)}] (съехал влево); ` +
    `ЦЕЛЬ: x [${(bandLeft + halfWidth).toFixed(0)}..${(bandLeft + 2 * halfWidth).toFixed(0)}] (на месте)`,
);

// ---------- SVG ----------

const INK = '#2b2620';
const MUTED = '#8a8577';
const ACCENT = '#2b6cb0';
const WARN = '#b04a2b';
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

const docHeightPx = planBefore.heightPx;
// Высота однострочной рамки — из НАСТОЯЩЕГО плана (не из высоты документа:
// та включает зоны-росты между строками и больше рамки).
const frameHeightPx = framesBefore[0].heightPx;
const targetX = bandLeft + halfWidth;
const targetFrame =
  `<rect x="${targetX.toFixed(1)}" y="${padPx.toFixed(1)}" width="${halfWidth.toFixed(1)}" height="${frameHeightPx.toFixed(1)}" ` +
  `fill="none" rx="${theme.rowFrame.radiusPx}" stroke="${MUTED}" stroke-width="1" stroke-dasharray="4 4"/>`;
const targetRow = (() => {
  const rowWidthPx = measurer.measureTextWidthPx('Tg');
  const rowXPx = targetX + Math.max(0, (halfWidth - rowWidthPx) / 2);
  const rowTopPx = padPx + padPx; // верх рамки + внутренний паддинг (как в плане)
  return `<text x="${rowXPx.toFixed(1)}" y="${(rowTopPx + 14).toFixed(1)}" font-family="Roboto, sans-serif" font-size="18" fill="${INK}">Tg</text>`;
})();

const TITLE_H = 28;
const GAP = 30;
let y = 24;
const sections = [];
const pushSection = (title, titleColor, inner, heightPx) => {
  sections.push(
    `<text x="16" y="${(y + 20).toFixed(1)}" font-family="Roboto, sans-serif" font-size="15" fill="${titleColor}">${esc(title)}</text>\n` +
      `<g transform="translate(0,${(y + TITLE_H).toFixed(1)})"><rect x="0" y="0" width="${WIDTH_PX}" height="${heightPx.toFixed(1)}" fill="#f6f2e8"/>${inner}</g>`,
  );
  y += TITLE_H + heightPx + GAP;
};

pushSection(
  'ДО — полоса из пары ½+½: «Проверь звучание» слева, «Tg» справа',
  '#333',
  drawReal(planBefore),
  docHeightPx,
);
pushSection(
  'СЕГОДНЯ (без правки №3) — удалили левую: «Tg» съезжает влево, становится левой',
  WARN,
  drawReal(planToday),
  docHeightPx,
);
pushSection(
  'ЦЕЛЬ (правка №3) — «Tg» остаётся на правой половине, слева зазор, «таблица сохранена»',
  ACCENT,
  targetFrame + targetRow,
  frameHeightPx,
);

const noteY = y + 6;
const totalH = noteY + 58;
const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH_PX * S} ${(totalH * S).toFixed(0)}" ` +
  `width="${WIDTH_PX * S}" height="${(totalH * S).toFixed(0)}">\n` +
  `<rect width="100%" height="100%" fill="#faf8f3"/>\n<g transform="scale(${S})">\n` +
  sections.join('\n') +
  `\n<text x="16" y="${noteY.toFixed(1)}" font-size="12" fill="${ACCENT}">` +
  `правка №3: у выжившего хранится офсет (доля от левого края полосы); нет поля — прежняя упаковка, старые JSON читаются</text>\n` +
  `<text x="16" y="${(noteY + 20).toFixed(1)}" font-size="12" fill="${ACCENT}">` +
  `undo возвращает пару целиком; удаление правого члена поведение не меняет (он и так у левого края)</text>\n</g></svg>\n`;

const outDir = resolve(import.meta.dirname);
writeFileSync(`${outDir}/merge.svg`, svg);
console.log(`\nSVG → ${outDir}/merge.svg  (${WIDTH_PX * S}x${(totalH * S).toFixed(0)})`);
