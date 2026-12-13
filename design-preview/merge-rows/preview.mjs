/**
 * Превью Т2а S6: объединение двух текст-строк «в полную длину».
 *
 * Берёт НАСТОЯЩИЙ домен и рендер (скомпилированный tsc в gen/):
 *   1. Фикстура «ДО» — две соседние полосы-одиночки (каждая на всю ширину);
 *   2. mergeTextLines(nb, [l1, l2]) — настоящая доменная операция;
 *   3. layout + buildNotebookDrawPlan для обоих состояний;
 *   4. Один SVG: «ДО» (две строки) и «ПОСЛЕ» (одна объединённая).
 *
 * Сборка gen/ (один раз, из корня репозитория):
 *   npx tsc --ignoreConfig src/domain/tabulature/model.ts \
 *     src/infrastructure/rendering/plan.ts src/infrastructure/rendering/theme.ts \
 *     src/domain/layout-engine/index.ts \
 *     --outDir <genDir> --rootDir src --target es2022 --module esnext \
 *     --moduleResolution bundler --skipLibCheck
 *   node design-preview/t2-zones/fix-imports.mjs <genDir>
 *
 * Запуск:  node design-preview/merge-rows/preview.mjs <genDir>
 * Выход:   design-preview/merge-rows/merge.svg + отчёт в stdout.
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
  id: 'merge-preview',
  name: 'Превью объединения',
  albumId: null,
  lines: [
    {
      kind: 'text-band',
      id: 'b1',
      lines: [
        { kind: 'text', id: 'l1', text: 'Разминка: играем медленно, следи за ровностью тона' },
      ],
    },
    {
      kind: 'text-band',
      id: 'b2',
      lines: [
        { kind: 'text', id: 'l2', text: 'Переход на A: повтори двумя пальцами, потом ускорись' },
      ],
    },
  ],
};

// ---------- настоящая доменная операция ----------

const merged = mergeTextLines(nbBefore, ['l1', 'l2']);
if (!merged.ok) {
  console.error('mergeTextLines отказал:', merged.error);
  process.exit(1);
}
const nbAfter = merged.value;
const band = nbAfter.lines[0];
const member = band.lines[0];
console.log(
  `mergeTextLines: полос ${nbBefore.lines.length} → ${nbAfter.lines.length}; ` +
    `длина итога: ${member.length ?? 'нет поля (= вся ширина)'}; ` +
    `текст: ${JSON.stringify(member.text)}`,
);

// ---------- входные числа, как в приложении (t1-frames) ----------

const WIDTH_PX = 800; // планшет (TuneDraft_Tablet)
const ADVANCE_PX = 9.6; // measureMonoAdvancePx(fonts.fretDigits): моно 16px ≈ 9.6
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
const planAfter = planOf(nbAfter);

const report = (label, plan) => {
  const frames = plan.primitives
    .filter((p) => p.kind === 'rowBandFrame')
    .sort((a, b) => a.yPx - b.yPx);
  console.log(`\n=== ${label}: heightPx=${plan.heightPx.toFixed(1)} ===`);
  frames.forEach((f, j) =>
    console.log(
      `  рамка #${j} x [${f.xPx.toFixed(1)} .. ${(f.xPx + f.widthPx).toFixed(1)}] ` +
        `y [${f.yPx.toFixed(1)} .. ${(f.yPx + f.heightPx).toFixed(1)}]`,
    ),
  );
  for (const p of plan.primitives) {
    if (p.kind === 'textRow') {
      console.log(
        `  строка переноса #${p.rowIndex}: ${JSON.stringify(p.text)} @ x=${p.xPx.toFixed(1)} y=${p.yPx.toFixed(1)}`,
      );
    }
  }
};
report('ДО', planBefore);
report('ПОСЛЕ', planAfter);

// ---------- SVG: два состояния одним листом ----------

const INK = '#2b2620';
const MUTED = '#8a8577';
const ACCENT = '#2b6cb0';
const S = 1.4;
const GAP = 44; // зазор между секциями ДО/ПОСЛЕ
const TITLE_H = 28;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function docSvg(plan, dy) {
  let out = '';
  for (const p of plan.primitives) {
    if (p.kind === 'rowBandFrame') {
      out +=
        `<rect x="${p.xPx.toFixed(1)}" y="${(p.yPx + dy).toFixed(1)}" width="${p.widthPx.toFixed(1)}" height="${p.heightPx.toFixed(1)}" ` +
        `fill="none" rx="${theme.rowFrame.radiusPx}" stroke="${MUTED}" stroke-width="1" stroke-dasharray="4 4"/>`;
    }
    if (p.kind === 'textRow') {
      out +=
        `<text x="${p.xPx.toFixed(1)}" y="${(p.yPx + dy + 14).toFixed(1)}" ` +
        `font-family="Roboto, sans-serif" font-size="18" fill="${INK}">${esc(p.text)}</text>`;
    }
  }
  return out;
}

const dyBefore = TITLE_H;
const dyAfter = TITLE_H + planBefore.heightPx + GAP;
const totalH = dyAfter + planAfter.heightPx + 30;
const accentNote = (() => {
  const y = planAfter.heightPx + dyAfter + 20;
  return (
    `<text x="16" y="${y.toFixed(1)}" font-size="12" fill="${ACCENT}">` +
    `одна полоса на всю ширину: тексты склеены через '\\n', рендер несёт их как один абзац ` +
    `(перенос по ширине, ADR-0005 п.5)</text>`
  );
})();

const svg =
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH_PX * S} ${(totalH * S).toFixed(0)}" ` +
  `width="${WIDTH_PX * S}" height="${(totalH * S).toFixed(0)}">\n` +
  `<rect width="100%" height="100%" fill="#faf8f3"/>\n` +
  `<g transform="scale(${S})">\n` +
  `<text x="16" y="${(dyBefore - 8).toFixed(1)}" font-family="Roboto, sans-serif" font-size="15" fill="#333">` +
  `ДО — две текст-строки, каждая в полную длину (высота документа ${planBefore.heightPx.toFixed(0)}px)</text>\n` +
  `<g transform="translate(0,${dyBefore.toFixed(1)})"><rect x="0" y="0" width="${WIDTH_PX}" height="${planBefore.heightPx.toFixed(1)}" fill="#f6f2e8"/>${docSvg(planBefore, 0)}</g>\n` +
  `<text x="16" y="${(dyAfter - 8).toFixed(1)}" font-family="Roboto, sans-serif" font-size="15" fill="#333">` +
  `ПОСЛЕ — «Объединить строки»: одна полоса (высота ${planAfter.heightPx.toFixed(0)}px, было ${nbBefore.lines.length} полосы, стала ${nbAfter.lines.length})</text>\n` +
  `<g transform="translate(0,${dyAfter.toFixed(1)})"><rect x="0" y="0" width="${WIDTH_PX}" height="${planAfter.heightPx.toFixed(1)}" fill="#f6f2e8"/>${docSvg(planAfter, 0)}</g>\n` +
  `${accentNote}\n` +
  `</g></svg>\n`;

const outDir = resolve(import.meta.dirname);
writeFileSync(`${outDir}/merge.svg`, svg);
console.log(`\nSVG → ${outDir}/merge.svg  (${WIDTH_PX * S}x${(totalH * S).toFixed(0)})`);
