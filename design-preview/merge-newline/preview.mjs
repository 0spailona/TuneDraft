/**
 * Превью правки №1 (этап переноса): содержимое объединённой строки
 * отображается В ВИДЕ НЕСКОЛЬКИХ СТРОЧЕК — `\n` в модели — видимый разрыв
 * (ADR-0005 п.5, ревизия правкой №1 2026-12-06: wrapTextLine режет текст на
 * абзацы по явным переводам строки, каждый абзац укладывается жадно).
 *
 * ДО и ПОСЛЕ — настоящий пайплайн: обе рамки и все строки переноса берутся
 * из фактического плана. Локальный \n-aware расчёт (жадная укладка внутри
 * абзаца — тот же алгоритм, что в wrapTextLine) остаётся НЕЗАВИСИМОЙ СВЕРКОЙ:
 * скрипт падает, если план разошёлся с расчётом.
 *
 * design-preview/merge-rows/ — архив (склейка пробелом ДО правки №1),
 * см. его README.
 *
 * Сборка gen/ (один раз, из корня репозитория):
 *   npx tsc --ignoreConfig src/domain/tabulature/model.ts \
 *     src/infrastructure/rendering/plan.ts src/infrastructure/rendering/theme.ts \
 *     src/domain/layout-engine/index.ts \
 *     --outDir <genDir> --rootDir src --target es2022 --module esnext \
 *     --moduleResolution bundler --skipLibCheck
 *   node design-preview/t2-zones/fix-imports.mjs <genDir>
 *
 * Запуск:  node design-preview/merge-newline/preview.mjs <genDir>
 * PNG:     rsvg-convert -o merge.png merge.svg
 * Выход:   design-preview/merge-newline/merge.svg (+ merge.png) и отчёт.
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

// ---------- фикстура «ДО»: две полосы-одиночки на всю ширину ----------

const nbBefore = {
  version: 1,
  id: 'merge-newline-preview',
  name: 'Превью переноса при объединении',
  albumId: null,
  lines: [
    { kind: 'text-band', id: 'b1', lines: [{ kind: 'text', id: 'l1', text: 'Проверь звучание' }] },
    { kind: 'text-band', id: 'b2', lines: [{ kind: 'text', id: 'l2', text: 'Tg' }] },
  ],
};

// ---------- настоящая доменная операция ----------

const merged = mergeTextLines(nbBefore, ['l1', 'l2']);
if (!merged.ok) {
  console.error('mergeTextLines отказал:', merged.error);
  process.exit(1);
}
const nbAfter = merged.value;
const member = nbAfter.lines[0].lines[0];
console.log(
  `mergeTextLines: полос ${nbBefore.lines.length} → ${nbAfter.lines.length}; ` +
    `текст модели: ${JSON.stringify(member.text)} (\\n уже в модели)`,
);

// ---------- входные числа, как в приложении (t1-frames) ----------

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
const planBefore = planOf(nbBefore);
const planAfter = planOf(nbAfter); // правка №1 в плане: '\n' — видимый разрыв

const framesBefore = planBefore.primitives
  .filter((p) => p.kind === 'rowBandFrame')
  .sort((a, b) => a.yPx - b.yPx);
const rowsBefore = planBefore.primitives.filter((p) => p.kind === 'textRow');
const framesAfter = planAfter.primitives
  .filter((p) => p.kind === 'rowBandFrame')
  .sort((a, b) => a.yPx - b.yPx);
const rowsAfter = planAfter.primitives
  .filter((p) => p.kind === 'textRow')
  .sort((a, b) => a.rowIndex - b.rowIndex);
const frameAfter = framesAfter[0];
if (frameAfter === undefined || rowsAfter.length === 0) {
  console.error('В плане не нашлась рамка/строка объединённой полосы');
  process.exit(1);
}

// Метрики строки: высота однострочной рамки минус паддинги (тема) = высота строки.
const padPx = theme.rowFrame.padPx;
const rowHeightPx = framesBefore[0].heightPx - 2 * padPx;

// ---------- НЕЗАВИСИМАЯ СВЕРКА (жадная \n-aware укладка, как в wrapTextLine) --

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

// Ось переноса члена — его сегмент (у одиночки доля 1 = рамка минус паддинги).
const targetRows = wrapNewline(member.text, frameAfter.widthPx - 2 * padPx);
const targetHeightPx = targetRows.length * rowHeightPx + 2 * padPx;
const planRowTexts = rowsAfter.map((r) => r.text);
const rowsMatch =
  planRowTexts.length === targetRows.length && planRowTexts.every((t, i) => t === targetRows[i]);
const heightMatch = Math.abs(frameAfter.heightPx - targetHeightPx) < 0.01;
if (!rowsMatch || !heightMatch) {
  console.error(
    `ПЛАН РАЗОШЁЛСЯ С \\n-РАСЧЁТОМ: строки плана ${JSON.stringify(planRowTexts)} ` +
      `vs расчёт ${JSON.stringify(targetRows)}; высота ${frameAfter.heightPx.toFixed(1)} vs ${targetHeightPx.toFixed(1)}`,
  );
  process.exit(1);
}

console.log(
  `\nДО: рамок ${framesBefore.length} (по ${framesBefore[0].heightPx.toFixed(1)}px), ` +
    `строк текста ${rowsBefore.length}`,
);
console.log(
  `ПОСЛЕ (фактический план, правка №1): рамка x [${frameAfter.xPx.toFixed(1)} .. ` +
    `${(frameAfter.xPx + frameAfter.widthPx).toFixed(1)}], высота ${frameAfter.heightPx.toFixed(1)}px, ` +
    `видимых строк ${rowsAfter.length}: ${JSON.stringify(planRowTexts)}`,
);
console.log(`сверка с локальным \\n-расчётом: строки и высота совпали ✓`);

// ---------- SVG: два состояния одним листом ----------

const INK = '#2b2620';
const MUTED = '#8a8577';
const ACCENT = '#2b6cb0';
const S = 1.4;
const GAP = 44;
const TITLE_H = 28;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const beforeSvg = () => {
  let out = '';
  for (const f of framesBefore) {
    out +=
      `<rect x="${f.xPx.toFixed(1)}" y="${f.yPx.toFixed(1)}" width="${f.widthPx.toFixed(1)}" height="${f.heightPx.toFixed(1)}" ` +
      `fill="none" rx="${theme.rowFrame.radiusPx}" stroke="${MUTED}" stroke-width="1" stroke-dasharray="4 4"/>`;
  }
  for (const r of rowsBefore) {
    out +=
      `<text x="${r.xPx.toFixed(1)}" y="${(r.yPx + 14).toFixed(1)}" ` +
      `font-family="Roboto, sans-serif" font-size="18" fill="${INK}">${esc(r.text)}</text>`;
  }
  return out;
};

// Объединённая полоса: рамка и строки переноса — из фактического плана.
const afterSvg = () => {
  let out =
    `<rect x="${frameAfter.xPx.toFixed(1)}" y="${frameAfter.yPx.toFixed(1)}" width="${frameAfter.widthPx.toFixed(1)}" height="${frameAfter.heightPx.toFixed(1)}" ` +
    `fill="none" rx="${theme.rowFrame.radiusPx}" stroke="${MUTED}" stroke-width="1" stroke-dasharray="4 4"/>`;
  for (const r of rowsAfter) {
    out +=
      `<text x="${r.xPx.toFixed(1)}" y="${(r.yPx + 14).toFixed(1)}" ` +
      `font-family="Roboto, sans-serif" font-size="18" fill="${INK}">${esc(r.text)}</text>`;
  }
  return out;
};

const planHeightBefore = planBefore.heightPx;
const dyBefore = TITLE_H;
const dyAfter = TITLE_H + planHeightBefore + GAP;
const totalH = dyAfter + frameAfter.heightPx + 84;

const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH_PX * S} ${(totalH * S).toFixed(0)}" ` +
  `width="${WIDTH_PX * S}" height="${(totalH * S).toFixed(0)}">\n` +
  `<rect width="100%" height="100%" fill="#faf8f3"/>\n` +
  `<g transform="scale(${S})">\n` +
  `<text x="16" y="${(dyBefore - 8).toFixed(1)}" font-family="Roboto, sans-serif" font-size="15" fill="#333">` +
  `ДО — две текст-строки, каждая в полную длину</text>\n` +
  `<g transform="translate(0,${dyBefore.toFixed(1)})"><rect x="0" y="0" width="${WIDTH_PX}" height="${planHeightBefore.toFixed(1)}" fill="#f6f2e8"/>${beforeSvg()}</g>\n` +
  `<text x="16" y="${(dyAfter - 8).toFixed(1)}" font-family="Roboto, sans-serif" font-size="15" fill="#333">` +
  `ПОСЛЕ — «Объединить строки»: одна рамка, содержимое — ДВЕ видимые строчки (перенос по '\\n')</text>\n` +
  `<g transform="translate(0,${dyAfter.toFixed(1)})"><rect x="0" y="0" width="${WIDTH_PX}" height="${targetHeightPx.toFixed(1)}" fill="#f6f2e8"/>${afterSvg()}</g>\n` +
  `<text x="16" y="${(dyAfter + frameAfter.heightPx + 48).toFixed(1)}" font-size="12" fill="${ACCENT}">` +
  `правка №1 внедрена: '\\n' — видимый разрыв строки; рамка и строки переноса взяты из фактического плана (сверены с локальным расчётом)</text>\n` +
  `</g></svg>\n`;

const outDir = resolve(import.meta.dirname);
writeFileSync(`${outDir}/merge.svg`, svg);
console.log(`\nSVG → ${outDir}/merge.svg  (${WIDTH_PX * S}x${(totalH * S).toFixed(0)})`);
