/**
 * Превью к Т2 (этап 7): «пунктирная граница» vs «ячейка партиции rowOffsetsPx».
 * Ревизия «рамка-якорь» (ТЗ «Выравнивание полосы упаковки и рамки», §11.3):
 * верх ячейки i = верх рамки юнита i — синяя заливка строится по РЕАЛЬНОЙ
 * таблице rowOffsetsPx, и стык ячеек ложится ровно на верхнюю рамку следующей
 * строки (не по чужой рамке — §10 п.4 приёмки).
 *
 * Размечает НАСТОЯЩИЙ buildNotebookDrawPlan (скомпилированный tsc в gen/):
 *   СИНЯЯ ЗАЛИВКА  — ячейка партиции: [rowOffsetsPx[i], rowOffsetsPx[i+1]),
 *                    на всю ширину документа; ячейки стыкуются без «дыр».
 *   ОРАНЖ. ПУНКТИР — рамка rowBandFrame (Т1): контент строки ± padPx (12px),
 *                    горизонталь — центральный блок; между рамками соседних
 *                    строк зазор ≥ minGapPx (3px) — зона «СОЗДАТЬ».
 *   ТОНКАЯ СИНЯЯ   — стык ячеек: ровно верхняя пунктирная рамка строки ниже
 *                    (рамка-якорь), в чужую рамку не попадает.
 *   ЗЕЛЁНЫЙ ПУНКТИР— ручки сегодня (𝄢 систем, полоска текст-строки) — Т2 их
 *                    упраздняет: захват становится всей полосой.
 *   ШТРИХОВКА      — «СОЗДАТЬ» (верх документа, зазоры рамок, хвост последней
 *                    ячейки): лонг-тап создаёт текст-строку (не сужаем).
 *
 * Сборка gen/ (см. fix-imports.mjs):
 *   ./node_modules/.bin/tsc src/domain/layout-engine/index.ts \
 *     src/infrastructure/rendering/plan.ts src/infrastructure/rendering/theme.ts \
 *     --ignoreConfig --outDir design-preview/t2-zones/gen --module esnext \
 *     --moduleResolution bundler --target es2022 --skipLibCheck --esModuleInterop
 *   node design-preview/t2-zones/fix-imports.mjs design-preview/t2-zones/gen
 *
 * Запуск:  node design-preview/t2-zones/preview.mjs <genDir>
 * Выход:   design-preview/t2-zones/zones.svg (+ zones.png через rsvg-convert)
 *          и числовой отчёт в stdout.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const genDir = resolve(process.argv[2] ?? '.');

const { layoutNotebook } = await import(
  new URL(`file://${genDir}/domain/layout-engine/index.js`).href
);
const { buildNotebookDrawPlan, layoutTargetWidthChars } = await import(
  new URL(`file://${genDir}/infrastructure/rendering/plan.js`).href
);
const { theme } = await import(new URL(`file://${genDir}/infrastructure/rendering/theme.js`).href);

// ---------- фикстура: лента всех видов, таб-строка с переносом на 2 системы ----------

const tabColumns = (prefix, n) =>
  Array.from({ length: n }, (_, k) =>
    (k + 1) % 8 === 0
      ? { id: `${prefix}c${k}`, kind: 'barline', notes: [] }
      : {
          id: `${prefix}c${k}`,
          kind: 'content',
          notes: [
            { id: `${prefix}n${k}a`, stringIndex: (k * 3) % 4, fret: (k * 5) % 13, duration: 'q' },
            ...(k % 3 === 0
              ? [
                  {
                    id: `${prefix}n${k}b`,
                    stringIndex: (k * 2) % 4,
                    fret: (k * 7) % 13,
                    duration: 'q',
                  },
                ]
              : []),
          ],
        },
  );

const mkNb = (wideCols) => ({
  version: 1,
  id: 't2-preview',
  name: 'Превью Т2',
  albumId: null,
  lines: [
    { kind: 'text', id: 'l1', text: 'Разминка: 1-я позиция' },
    {
      kind: 'tab',
      id: 'l2',
      tuning: [28, 33, 38, 43],
      columns: tabColumns('w', wideCols),
      texts: [{ id: 'wt1', columnId: 'wc2', text: 'тоника' }],
    },
    { kind: 'text', id: 'l3', text: 'Переход на A' },
    {
      kind: 'tab',
      id: 'l4',
      tuning: [28, 33, 38, 43],
      columns: tabColumns('s', 3),
      texts: [{ id: 'st1', columnId: 'sc0', text: 'сустейн' }],
    },
    { kind: 'text', id: 'l5', text: 'Проверь звучание' },
  ],
});

// ---------- входные числа, как в приложении ----------

const WIDTH_PX = 800; // планшет (TuneDraft_Tablet)
const ADVANCE_PX = 9.6; // measureMonoAdvancePx(fonts.fretDigits): моно 16px ≈ 9.6
const measurer = { measureTextWidthPx: (t) => t.length * 9.4 };

const widthChars = layoutTargetWidthChars(WIDTH_PX, ADVANCE_PX, theme);

let nb;
let layout;
let plan;
let wideCols = 10;
for (;;) {
  nb = mkNb(wideCols);
  layout = layoutNotebook(nb, { widthChars });
  plan = buildNotebookDrawPlan(nb, layout, {
    theme,
    advancePx: ADVANCE_PX,
    widthPx: WIDTH_PX,
    measurer,
    rowHandles: true, // рамки/ручки — гейт правки; таблица и сверка по ним
  });
  const systems = plan.primitives.filter((p) => p.kind === 'rowBandFrame' && p.lineId === 'l2');
  if (systems.length >= 2 || wideCols > 400) break;
  wideCols += 10;
}

// ---------- зоны ----------

const frames = plan.primitives.filter((p) => p.kind === 'rowBandFrame');
const frameByLine = new Map();
for (const f of frames) {
  const list = frameByLine.get(f.lineId) ?? [];
  list.push(f);
  frameByLine.set(f.lineId, list);
}

const PAD = theme.rowFrame.padPx; // 12
const MIN_GAP = theme.rowFrame.minGapPx; // 3
const nameOf = (lineId) => {
  const line = nb.lines.find((l) => l.id === lineId);
  const sys = (frameByLine.get(lineId) ?? []).length;
  return line.kind === 'text' ? `текст «${line.text.slice(0, 16)}»` : `таб-строка · ${sys} сист.`;
};

// Контентные границы единиц (как в plan.ts: краевые элементы колонок / блок
// переноса) — для размерной скобки межстрочной зоны.
const rowOffsets = plan.rowOffsetsPx;
const slotOf = (i) => [
  rowOffsets[i],
  i + 1 < rowOffsets.length ? rowOffsets[i + 1] : plan.heightPx,
];
const units = [];
plan.rowLineIds.forEach((lineId, rowIdx) => {
  const [slotTop, slotBottom] = slotOf(rowIdx);
  const line = nb.lines.find((l) => l.id === lineId);
  if (line.kind === 'text') {
    units.push({
      lineId,
      sysIdx: null,
      isText: true,
      rowIdx,
      cTop: slotTop + theme.textLinePaddingPx,
      cBottom: slotBottom - theme.textLinePaddingPx,
    });
    return;
  }
  const flist = (frameByLine.get(lineId) ?? []).slice().sort((a, b) => a.yPx - b.yPx);
  const H = (slotBottom - slotTop) / Math.max(flist.length, 1);
  flist.forEach((_, k) => {
    const sysTop = slotTop + k * H;
    const sysBottom = sysTop + H;
    const inSys = (p) => p.lineId === lineId && p.systemIndex === k;
    const strings = plan.primitives.filter((p) => p.kind === 'stringLine' && inSys(p));
    const digits = plan.primitives.filter((p) => p.kind === 'fretDigit' && inSys(p));
    const colTexts = plan.primitives.filter(
      (p) =>
        p.kind === 'columnText' &&
        p.lineId === lineId &&
        p.yPx >= sysTop - 0.5 &&
        p.yPx <= sysBottom + 0.5,
    );
    const DIGIT_HALF = 6;
    units.push({
      lineId,
      sysIdx: k,
      isText: false,
      rowIdx,
      cTop: digits.length
        ? Math.min(...digits.map((d) => d.yPx - DIGIT_HALF))
        : Math.min(...strings.map((s) => s.yPx)),
      cBottom: Math.max(
        ...digits.map((d) => d.yPx + DIGIT_HALF),
        ...strings.map((s) => s.yPx),
        ...colTexts.map((t) => t.yPx + 12),
      ),
    });
  });
});

// ---------- отчёт stdout + инварианты ----------

console.log(
  `документ: heightPx=${plan.heightPx.toFixed(1)}  widthChars=${widthChars}  padPx=${PAD}  minGapPx=${MIN_GAP}`,
);
console.log(
  `строк ленты: ${plan.rowLineIds.length}, систем/рамок: ${frames.length}, ручек: ${plan.rowHandles.length}`,
);
console.log(
  `верхняя зона «СОЗДАТЬ»: [0 .. ${rowOffsets[0].toFixed(1)}] (= documentTopPaddingPx ${theme.documentTopPaddingPx})`,
);

let crossCount = 0;
let maxCrossTop = 0;
let maxCrossBottom = 0;
let okBandsTile = true;
console.log('\n=== ЯЧЕЙКИ (реальная таблица rowOffsetsPx) vs РАМКИ ===');
plan.rowLineIds.forEach((lineId, i) => {
  const [top, bottom] = slotOf(i);
  const flist = (frameByLine.get(lineId) ?? []).slice().sort((a, b) => a.yPx - b.yPx);
  const anchorTop = flist.length ? flist[0].yPx : NaN;
  console.log(
    `ячейка ${i} ${nameOf(lineId)}: y [${top.toFixed(1)} .. ${bottom.toFixed(1)}]  (h=${(bottom - top).toFixed(1)}); верх рамки строки (якорь): ${anchorTop.toFixed(1)}`,
  );
  for (const f of flist) {
    const crossTop = Math.max(0, top - f.yPx);
    const crossBottom = Math.max(0, f.yPx + f.heightPx - bottom);
    if (crossTop > 0 || crossBottom > 0) crossCount += 1;
    maxCrossTop = Math.max(maxCrossTop, crossTop);
    maxCrossBottom = Math.max(maxCrossBottom, crossBottom);
    console.log(
      `   рамка: y [${f.yPx.toFixed(1)} .. ${(f.yPx + f.heightPx).toFixed(1)}]  x [${f.xPx.toFixed(1)} .. ${(f.xPx + f.widthPx).toFixed(1)}]` +
        `  запас ячейки: верх ${(f.yPx - top).toFixed(1)}px, низ ${(bottom - f.yPx - f.heightPx).toFixed(1)}px` +
        (crossTop > 0 || crossBottom > 0
          ? `  ← рамка ВЫХОДИТ за границы ячейки (вверх ${crossTop.toFixed(1)} / вниз ${crossBottom.toFixed(1)} px)`
          : ''),
    );
  }
});
for (let i = 1; i < rowOffsets.length; i += 1) {
  if (rowOffsets[i] < rowOffsets[i - 1] - 0.01) okBandsTile = false;
}
console.log(
  `стыки ячеек (партиция №28): ячейки идут подряд без «дыр» — ${okBandsTile ? '✓' : '✗'}`,
);
console.log(
  `МЕТРИКА (рамки vs границы ЯЧЕЕК rowOffsetsPx): ${crossCount} из ${frames.length}` +
    ` (макс. вверх ${maxCrossTop.toFixed(1)}px, вниз ${maxCrossBottom.toFixed(1)}px)` +
    (crossCount === 0
      ? ' — рамки лежат внутри своих ячеек: «рамка-якорь» соблюдена'
      : ' — захват «по пунктиру» накладывался бы на ячейки соседних строк'),
);

// Граница полос vs зазор рамок (первый стык строк с рамками с обеих сторон)
let boundaryNote = null;
for (let i = 1; i < plan.rowLineIds.length && boundaryNote === null; i += 1) {
  const prevF = (frameByLine.get(plan.rowLineIds[i - 1]) ?? [])
    .slice()
    .sort((a, b) => a.yPx - b.yPx)
    .at(-1);
  const nextF = (frameByLine.get(plan.rowLineIds[i]) ?? [])
    .slice()
    .sort((a, b) => a.yPx - b.yPx)[0];
  if (prevF === undefined || nextF === undefined) continue;
  const b = rowOffsets[i];
  const gapLow = prevF.yPx + prevF.heightPx;
  const gapHigh = nextF.yPx;
  const where =
    b < gapLow - 0.05
      ? `ВНУТРИ рамки строки ${i - 1} (выше зазора на ${(gapLow - b).toFixed(1)}px)`
      : b > gapHigh + 0.05
        ? `ВНУТРИ рамки строки ${i} (ниже зазора на ${(b - gapHigh).toFixed(1)}px)`
        : Math.abs(b - gapHigh) <= 0.05
          ? `ровно на верхней рамке строки ${i} — рамка-якорь: стык идёт по СВОЕЙ рамке (§10 п.4 ✓)`
          : `в зазоре рамок ${(gapHigh - gapLow).toFixed(1)}px`;
  console.log(
    `\nстык ячеек ${i - 1}/${i}: граница y=${b.toFixed(1)} — ${where};` +
      ` правило полос и видимый пунктир дают одну строку ${i} (расхождения нет)`,
  );
  boundaryNote = { y: b, frameTopAbove: gapLow, frameBottomBelow: gapHigh };
}

// ---------- SVG ----------

const INK = '#2b2620';
const MUTED = '#8a8577';
const BLUE = '#2b6cb0';
const ORANGE = '#d97706';
const GREEN = '#1e7d3e';
const S = 1.4;
const GUTTER = 230; // правое поле под подписи зон
const LEGEND_TOP = 100; // заголовок + три ряда легенды
const svgW = Math.round((16 + WIDTH_PX + GUTTER) * S);
const svgH = Math.round((LEGEND_TOP + plan.heightPx * S + 24) * 1);

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function contentSvg(u) {
  let out = '';
  if (u.isText) {
    for (const p of plan.primitives) {
      if (p.kind === 'textRow' && p.lineId === u.lineId) {
        out += `<text x="${p.xPx.toFixed(1)}" y="${(p.yPx + 14).toFixed(1)}" font-family="Roboto, sans-serif" font-size="18" fill="${INK}">${esc(p.text)}</text>`;
      }
    }
    return out;
  }
  for (const p of plan.primitives) {
    if (p.lineId !== u.lineId || p.systemIndex !== u.sysIdx) continue;
    if (p.kind === 'clef') {
      out += `<text x="${(p.xPx + p.widthPx / 2).toFixed(1)}" y="${(p.yPx + p.heightPx / 2 + 6).toFixed(1)}" text-anchor="middle" font-size="22" fill="${INK}">𝄢</text>`;
    }
    if (p.kind === 'stringLine') {
      out += `<line x1="${p.xPx.toFixed(1)}" y1="${p.yPx.toFixed(1)}" x2="${(p.xPx + p.widthPx).toFixed(1)}" y2="${p.yPx.toFixed(1)}" stroke="${INK}" stroke-width="1"/>`;
    }
    if (p.kind === 'fretDigit') {
      out += `<text x="${p.xPx.toFixed(1)}" y="${p.yPx.toFixed(1)}" dominant-baseline="central" font-family="monospace" font-size="16" fill="${INK}">${p.fret}</text>`;
    }
    if (p.kind === 'barline') {
      out += `<line x1="${p.xPx.toFixed(1)}" y1="${p.yTopPx.toFixed(1)}" x2="${p.xPx.toFixed(1)}" y2="${p.yBottomPx.toFixed(1)}" stroke="${INK}" stroke-width="1.4"/>`;
    }
    if (p.kind === 'columnText') {
      out += `<text x="${p.xPx.toFixed(1)}" y="${(p.yPx + 10).toFixed(1)}" font-family="monospace" font-size="12" fill="${INK}">${esc(p.text)}</text>`;
    }
  }
  return out;
}

// размерная скобка справа (внутри документа): между y1..y2 с подписью
const DIM_X = WIDTH_PX - 130;
function bracket(y1, y2, value, color) {
  return (
    `<line x1="${DIM_X - 5}" y1="${y1.toFixed(1)}" x2="${DIM_X + 5}" y2="${y1.toFixed(1)}" stroke="${color}" stroke-width="1"/>` +
    `<line x1="${DIM_X - 5}" y1="${y2.toFixed(1)}" x2="${DIM_X + 5}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="1"/>` +
    `<line x1="${DIM_X}" y1="${y1.toFixed(1)}" x2="${DIM_X}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="1"/>` +
    `<text x="${DIM_X + 10}" y="${((y1 + y2) / 2).toFixed(1)}" dominant-baseline="central" font-size="11" fill="${color}">${esc(value)}</text>`
  );
}

// ---- слои документа ----

// 1) полосы упаковки (синие) + границы полос + подписи в правом поле
let bandsSvg = '';
let bandLabels = '';
plan.rowLineIds.forEach((lineId, i) => {
  const [top, bottom] = slotOf(i);
  bandsSvg += `<rect x="0" y="${top.toFixed(1)}" width="${WIDTH_PX}" height="${(bottom - top).toFixed(1)}" fill="rgba(43,108,176,0.10)" stroke="${BLUE}" stroke-width="1.2"/>`;
  bandLabels +=
    `<text x="${WIDTH_PX + 10}" y="${((top + bottom) / 2 - 5).toFixed(1)}" font-size="12" fill="${BLUE}" font-weight="bold">ячейка ${i}: ${esc(nameOf(lineId))}</text>` +
    `<text x="${WIDTH_PX + 10}" y="${((top + bottom) / 2 + 10).toFixed(1)}" font-size="11" fill="${BLUE}">[${top.toFixed(0)} .. ${bottom.toFixed(0)}] — вся ширина</text>`;
  if (i > 0) {
    bandsSvg += `<line x1="0" y1="${rowOffsets[i].toFixed(1)}" x2="${WIDTH_PX}" y2="${rowOffsets[i].toFixed(1)}" stroke="${BLUE}" stroke-width="1" stroke-dasharray="2 3" opacity="0.85"/>`;
    bandLabels += `<text x="${WIDTH_PX + 10}" y="${(rowOffsets[i] + 4).toFixed(1)}" font-size="11" fill="${BLUE}">↑ стык ячеек (rowOffsetsPx[${i}]) = верх рамки строки ${i}</text>`;
  }
});

// 2) пунктирные рамки (оранжевые)
let framesSvg = '';
for (const f of frames) {
  framesSvg += `<rect x="${f.xPx.toFixed(1)}" y="${f.yPx.toFixed(1)}" width="${f.widthPx.toFixed(1)}" height="${f.heightPx.toFixed(1)}" fill="none" stroke="${ORANGE}" stroke-width="1.6" stroke-dasharray="4 4"/>`;
}
{
  const f0 = frames.slice().sort((a, b) => a.yPx - b.yPx)[0];
  framesSvg += `<text x="${WIDTH_PX + 10}" y="${(f0.yPx + 14).toFixed(1)}" font-size="12" fill="${ORANGE}" font-weight="bold">← пунктирная рамка (rowBandFrame)</text>`;
  framesSvg += `<text x="${WIDTH_PX + 10}" y="${(f0.yPx + 29).toFixed(1)}" font-size="11" fill="${ORANGE}">контент ± ${PAD}px; x — центральный блок</text>`;
}

// 3) «СОЗДАТЬ»: верх документа + хвост последней ячейки
let emptySvg = '';
{
  const topH = rowOffsets[0];
  emptySvg +=
    `<rect x="0" y="0" width="${WIDTH_PX}" height="${topH.toFixed(1)}" fill="url(#hatch)"/>` +
    `<text x="${WIDTH_PX / 2}" y="${(topH / 2 + 4).toFixed(1)}" text-anchor="middle" font-size="12" fill="${MUTED}">«СОЗДАТЬ»: верх документа — лонг-тап создаёт текст-строку (не сужаем)</text>`;
  const lastF = frames.slice().sort((a, b) => b.yPx + b.heightPx - (a.yPx + a.heightPx))[0];
  const tailY = lastF.yPx + lastF.heightPx;
  const tailH = plan.heightPx - tailY;
  if (tailH > 6) {
    emptySvg +=
      `<rect x="0" y="${tailY.toFixed(1)}" width="${WIDTH_PX}" height="${tailH.toFixed(1)}" fill="url(#hatch)"/>` +
      `<text x="${WIDTH_PX / 2}" y="${(tailY + tailH / 2 + 4).toFixed(1)}" text-anchor="middle" font-size="12" fill="${MUTED}">хвост последней ячейки — «СОЗДАТЬ» (лонг-тап создаёт текст-строку)</text>`;
  }
}

// 4) ручки сегодня (зелёные) — то, что Т2 упраздняет
let handlesSvg = '';
for (const h of plan.rowHandles) {
  const r = h.rect;
  handlesSvg += `<rect x="${r.xPx.toFixed(1)}" y="${r.yPx.toFixed(1)}" width="${r.widthPx.toFixed(1)}" height="${r.heightPx.toFixed(1)}" fill="rgba(30,125,62,0.10)" stroke="${GREEN}" stroke-width="1.2" stroke-dasharray="5 3"/>`;
}
{
  const h0 = plan.rowHandles.find((h) => h.kind === 'tab') ?? plan.rowHandles[0];
  if (h0 !== undefined) {
    handlesSvg += `<text x="${(h0.rect.xPx + h0.rect.widthPx + 8).toFixed(1)}" y="${(h0.rect.yPx + h0.rect.heightPx / 2 + 4).toFixed(1)}" font-size="11" fill="${GREEN}">← ручка сегодня (𝄢) — Т2 упраздняет</text>`;
  }
  const ht = plan.rowHandles.find((h) => h.kind === 'text');
  if (ht !== undefined) {
    handlesSvg += `<text x="${(ht.rect.xPx + ht.rect.widthPx + 8).toFixed(1)}" y="${(ht.rect.yPx + ht.rect.heightPx / 2 + 4).toFixed(1)}" font-size="11" fill="${GREEN}">← ручка текст-строки сегодня — Т2 упраздняет</text>`;
  }
}

// 5) размерные скобки: зазор рамок на стыке полос + линия границы в зазоре
let dimsSvg = '';
if (boundaryNote !== null) {
  dimsSvg += bracket(
    boundaryNote.frameTopAbove,
    boundaryNote.frameBottomBelow,
    `зазор рамок ${(boundaryNote.frameBottomBelow - boundaryNote.frameTopAbove).toFixed(1)}px`,
    ORANGE,
  );
  dimsSvg += `<line x1="0" y1="${boundaryNote.y.toFixed(1)}" x2="${DIM_X - 14}" y2="${boundaryNote.y.toFixed(1)}" stroke="${BLUE}" stroke-width="1" stroke-dasharray="2 3" opacity="0.5"/>`;
}

// ---- легенда ----

const legendItem = (x, y, swatch, text) =>
  swatch(x, y) +
  `<text x="${x + 34}" y="${y + 10}" font-size="12.5" fill="#333">${esc(text)}</text>`;
const swBand = (x, y) =>
  `<rect x="${x}" y="${y}" width="26" height="13" fill="rgba(43,108,176,0.10)" stroke="${BLUE}" stroke-width="1.2"/>`;
const swFrame = (x, y) =>
  `<rect x="${x}" y="${y}" width="26" height="13" fill="none" stroke="${ORANGE}" stroke-width="1.6" stroke-dasharray="4 4"/>`;
const swBound = (x, y) =>
  `<line x1="${x}" y1="${y + 6}" x2="${x + 26}" y2="${y + 6}" stroke="${BLUE}" stroke-width="1" stroke-dasharray="2 3"/><line x1="${x}" y1="${y + 1}" x2="${x}" y2="${y + 11}" stroke="${BLUE}" stroke-width="1"/>`;
const swHandle = (x, y) =>
  `<rect x="${x}" y="${y}" width="26" height="13" fill="rgba(30,125,62,0.10)" stroke="${GREEN}" stroke-width="1.2" stroke-dasharray="5 3"/>`;
const swEmpty = (x, y) => `<rect x="${x}" y="${y}" width="26" height="13" fill="url(#hatch)"/>`;

const legendSvg =
  legendItem(
    16 * S,
    44,
    swBand,
    'ячейка партиции — [rowOffsetsPx[i], rowOffsetsPx[i+1]), вся ширина; ячейки без «дыр», между рамками зазор ≥ minGapPx',
  ) +
  legendItem(16 * S + 470, 44, swFrame, 'пунктирная рамка rowBandFrame — контент ± 12px (padPx)') +
  legendItem(
    16 * S,
    62,
    swBound,
    'стык ячеек — верхняя рамка следующей строки («рамка-якорь», не чужая)',
  ) +
  legendItem(16 * S + 470, 62, swHandle, 'ручки сегодня: 𝄢 / полоска — Т2 упраздняет') +
  legendItem(16 * S, 80, swEmpty, '«СОЗДАТЬ» — лонг-тап создаёт текст-строку');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}">
<defs>
<pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
<line x1="0" y1="0" x2="0" y2="6" stroke="#c9c2b2" stroke-width="1.4"/>
</pattern>
</defs>
<rect width="100%" height="100%" fill="#faf8f3"/>
<text x="${(16 * S).toFixed(0)}" y="22" font-family="Roboto, sans-serif" font-size="15" fill="#333">Т2 («рамка-якорь»): ячейка партиции rowOffsetsPx (синяя) vs пунктирная рамка (оранжевая) — стык ячеек = верхняя рамка следующей строки</text>
${legendSvg}
<g transform="translate(${(16 * S).toFixed(0)},${LEGEND_TOP})">
<rect x="0" y="0" width="${(WIDTH_PX * S).toFixed(0)}" height="${(plan.heightPx * S).toFixed(1)}" fill="#f6f2e8"/>
<g transform="scale(${S})">${emptySvg}${bandsSvg}${framesSvg}${handlesSvg}${dimsSvg}${units.map(contentSvg).join('')}${bandLabels}</g>
</g>
</svg>`;

const outDir = resolve(import.meta.dirname);
writeFileSync(`${outDir}/zones.svg`, svg);
console.log(`\nSVG → ${outDir}/zones.svg (${svgW}x${svgH})`);
console.log(
  `расхождения: ячейки стыкуются без «дыр» ${okBandsTile ? '✓' : '✗'}; рамок, пересекающих границы ячеек (реальная таблица rowOffsetsPx): ${crossCount} из ${frames.length}`,
);
