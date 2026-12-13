/**
 * Превью «обвес» к ТЗ «Выравнивание полосы упаковки и рамки» (этап 7):
 * как было ДО рефакторинга (полоса ≠ рамка), с границами ВСЕГО ОБВЕСА строк.
 *
 * ИСТОРИЧЕСКИЙ СНИМОК (до шага 3 «рамка-якорь»): скрипт читает
 * [rowOffsetsPx[i], rowOffsetsPx[i+1]) как «полосу упаковки» по СТАРОЙ
 * семантике таблицы (стыки вплотную, верх слота = верх контента). Запуск на
 * gen/, собранном ПОСЛЕ шага 3, покажет уже якорные ячейки и НЕ воспроизведёт
 * этот снимок — эталон «как было»: obves.png в репозитории
 * (см. compare-now-vs-result.png, верхний блок).
 *
 * Фикстура: ровно 1 текст-строка + 1 таб-строка (1 система).
 * Размечает НАСТОЯЩИЙ buildNotebookDrawPlan (скомпилированный tsc в gen/):
 *   СИНЯЯ ЗАЛИВКА  — полоса строки в упаковке [rowOffsetsPx[i], rowOffsetsPx[i+1]),
 *                    вся ширина документа, стыкуется вплотную.
 *   ОРАНЖ. ПУНКТИР — рамка rowBandFrame: контент ± padPx (12px).
 *   ФИОЛЕТ. ПУНКТИР— границы КОНТЕНТА строки (краевые элементы колонки):
 *                    текст — блок переноса (± textLinePaddingPx 12 от полосы);
 *                    таб — верх/низ глифов цифр (± digitGlyphHalfPx 6 от струн).
 *   ФИОЛЕТ. ПОЛОСА — «обвес»: зона между рамкой и контентом (паддинг ± глифы).
 *   КРАСНЫЙ ПУНКТИР— стык полос (граница упаковки) — проходит по чужой рамке.
 *   ШТРИХОВКА      — пустое место (верх документа, низ под последней рамкой).
 *
 * Запуск:  node design-preview/t2-zones/preview-obves.mjs [genDir]
 * Выход:   design-preview/t2-zones/obves.svg (+ PNG через rsvg-convert)
 *          и числовой отчёт в stdout.
 */
import { writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const genDir = resolve(process.argv[2] ?? `${here}/gen`);

const { layoutNotebook } = await import(
  new URL(`file://${genDir}/domain/layout-engine/index.js`).href
);
const { buildNotebookDrawPlan, layoutTargetWidthChars } = await import(
  new URL(`file://${genDir}/infrastructure/rendering/plan.js`).href
);
const { theme } = await import(new URL(`file://${genDir}/infrastructure/rendering/theme.js`).href);

// ---------- фикстура: 1 текст + 1 таб (1 система) ----------

const tabColumns = (prefix, n) =>
  Array.from({ length: n }, (_, k) => ({
    id: `${prefix}c${k}`,
    kind: 'content',
    notes: [
      { id: `${prefix}n${k}a`, stringIndex: (k * 3) % 4, fret: (k * 5) % 13, duration: 'q' },
      ...(k % 2 === 0
        ? [{ id: `${prefix}n${k}b`, stringIndex: (k * 2) % 4, fret: (k * 7) % 13, duration: 'q' }]
        : []),
    ],
  }));

const nb = {
  version: 1,
  id: 'obves-preview',
  name: 'Превью обвеса',
  albumId: null,
  lines: [
    { kind: 'text', id: 'l1', text: 'Куплет первый — вступление' },
    {
      kind: 'tab',
      id: 'l2',
      tuning: [28, 33, 38, 43],
      columns: tabColumns('t', 6),
      texts: [{ id: 'tt1', columnId: 'tc2', text: 'сустейн' }],
    },
  ],
};

// ---------- входные числа, как в приложении ----------

const WIDTH_PX = 800; // планшет (TuneDraft_Tablet)
const ADVANCE_PX = 9.6; // measureMonoAdvancePx(fonts.fretDigits): моно 16px ≈ 9.6
const measurer = { measureTextWidthPx: (t) => t.length * 9.4 };

const widthChars = layoutTargetWidthChars(WIDTH_PX, ADVANCE_PX, theme);
const layout = layoutNotebook(nb, { widthChars });
const plan = buildNotebookDrawPlan(nb, layout, {
  theme,
  advancePx: ADVANCE_PX,
  widthPx: WIDTH_PX,
  measurer,
});

// ---------- зоны ----------

const PAD = theme.rowFrame.padPx; // 12
const DIGIT_HALF = theme.rowFrame.digitGlyphHalfPx; // 6
const frames = plan.primitives
  .filter((p) => p.kind === 'rowBandFrame')
  .slice()
  .sort((a, b) => a.yPx - b.yPx);
const frameByLine = new Map();
for (const f of frames) {
  const list = frameByLine.get(f.lineId) ?? [];
  list.push(f);
  frameByLine.set(f.lineId, list);
}
const rowOffsets = plan.rowOffsetsPx;
const slotOf = (i) => [
  rowOffsets[i],
  i + 1 < rowOffsets.length ? rowOffsets[i + 1] : plan.heightPx,
];

// Единицы (как в plan.ts первый проход): контентные границы краевых элементов.
const units = [];
plan.rowLineIds.forEach((lineId, rowIdx) => {
  const [slotTop, slotBottom] = slotOf(rowIdx);
  const line = nb.lines.find((l) => l.id === lineId);
  const flist = frameByLine.get(lineId) ?? [];
  if (line.kind === 'text') {
    // Контент текст-строки — по реальным примитивам переноса (слот шире
    // контента: в его хвост попадает рост межстрочной зоны, unitShiftsPx).
    const rows = plan.primitives.filter((p) => p.kind === 'textRow' && p.lineId === lineId);
    const lineHeight = theme.fonts.textLine.lineHeight;
    units.push({
      lineId,
      sysIdx: null,
      isText: true,
      rowIdx,
      slotTop,
      slotBottom,
      frame: flist[0],
      cTop: Math.min(...rows.map((r) => r.yPx)),
      cBottom: Math.max(...rows.map((r) => r.yPx)) + lineHeight,
      contentNote: `блок переноса: ${rows.length} строк × lineHeight ${lineHeight}px`,
    });
    return;
  }
  // Таб-строка фикстуры — 1 система: контент по примитивам системы.
  const inSys = (p) => p.lineId === lineId && p.systemIndex === 0;
  const strings = plan.primitives.filter((p) => p.kind === 'stringLine' && inSys(p));
  const digits = plan.primitives.filter((p) => p.kind === 'fretDigit' && inSys(p));
  const colTexts = plan.primitives.filter((p) => p.kind === 'columnText' && inSys(p));
  const f = flist[0];
  const cTop = Math.min(...digits.map((d) => d.yPx - DIGIT_HALF), ...strings.map((s) => s.yPx));
  const cBottom = Math.max(
    ...digits.map((d) => d.yPx + DIGIT_HALF),
    ...strings.map((s) => s.yPx),
    ...colTexts.map((t) => t.yPx + theme.fonts.columnText.fontSize),
  );
  units.push({
    lineId,
    sysIdx: 0,
    isText: false,
    rowIdx,
    slotTop,
    slotBottom,
    frame: f,
    cTop,
    cBottom,
    obvesTopNote: `паддинг ${PAD}px над глифами цифр`,
    obvesBottomNote: `паддинг ${PAD}px + запас оценки хвоста стопки текстов ${(f.yPx + f.heightPx - PAD - cBottom).toFixed(1)}px (первый проход оценивает хвост глифа кеглем)`,
  });
});

// ---------- отчёт stdout ----------

const f1 = (x) => x.toFixed(1);
console.log(
  `документ: heightPx=${f1(plan.heightPx)}  widthPx=${WIDTH_PX}  padPx=${PAD}  minGapPx=${theme.rowFrame.minGapPx}  digitGlyphHalfPx=${DIGIT_HALF}`,
);
console.log(`строк ленты: ${plan.rowLineIds.length}, рамок: ${frames.length}`);
console.log(
  `верхнее пустое место: [0 .. ${f1(rowOffsets[0])}] (= documentTopPaddingPx ${theme.documentTopPaddingPx})`,
);

let crossCount = 0;
console.log('\n=== ПОЛОСА vs РАМКА vs ОБВЕС (по строкам) ===');
for (const u of units) {
  const f = u.frame;
  const crossTop = Math.max(0, u.slotTop - f.yPx);
  const crossBottom = Math.max(0, f.yPx + f.heightPx - u.slotBottom);
  if (crossTop > 0 || crossBottom > 0) crossCount += 1;
  const kind = u.isText ? 'текст' : 'таб';
  console.log(`\nстрока ${u.rowIdx} (${kind}) lineId=${u.lineId}:`);
  console.log(
    `  полоса:      y [${f1(u.slotTop)} .. ${f1(u.slotBottom)}]  h=${f1(u.slotBottom - u.slotTop)}  (вся ширина дока)`,
  );
  console.log(
    `  рамка:       y [${f1(f.yPx)} .. ${f1(f.yPx + f.heightPx)}]  x [${f1(f.xPx)} .. ${f1(f.xPx + f.widthPx)}]`,
  );
  console.log(
    `  рамка относительно полосы: верх ${f1(u.slotTop - f.yPx)}px, низ ${f1(u.slotBottom - f.yPx - f.heightPx)}px`,
  );
  console.log(
    `  контент:     y [${f1(u.cTop)} .. ${f1(u.cBottom)}]  h=${f1(u.cBottom - u.cTop)}  (${u.contentNote ?? 'краевые элементы колонки: глифы цифр, струны, стопка текстов'})`,
  );
  console.log(
    `  обвес сверху (рамка → контент): ${f1(u.cTop - f.yPx)}px  (${u.isText ? 'паддинг текста' : u.obvesTopNote})`,
  );
  console.log(
    `  обвес снизу  (контент → рамка): ${f1(f.yPx + f.heightPx - u.cBottom)}px  (${u.isText ? 'паддинг текста' : u.obvesBottomNote})`,
  );
  console.log(`  хвост полосы под рамкой: ${f1(u.slotBottom - f.yPx - f.heightPx)}px`);
  if (crossTop > 0 || crossBottom > 0) {
    console.log(
      `  ← РАМКА ПЕРЕСЕКАЕТ ГРАНИЦУ ПОЛОС: вверх ${f1(crossTop)}px / вниз ${f1(crossBottom)}px`,
    );
  }
}
{
  const u0 = units[0];
  const u1 = units[1];
  const seam = rowOffsets[1];
  console.log(`\nстык полос 0/1: y=${f1(seam)}`);
  console.log(
    `  рамка таб-строки началась на y=${f1(u1.frame.yPx)} — стык НИЖЕ её верхнего пунктира на ${f1(seam - u1.frame.yPx)}px (проходит по чужой рамке)`,
  );
  console.log(
    `  хвост полосы текст-строки (${f1(u0.slotBottom - u0.frame.yPx - u0.frame.heightPx)}px) лежит ВНУТРИ рамки таб-строки`,
  );
}
console.log(`\nИТОГ: рамок, пересекающих границы полос: ${crossCount} из ${frames.length}`);

// ---------- SVG ----------

const INK = '#2b2620';
const MUTED = '#8a8577';
const BLUE = '#2b6cb0';
const ORANGE = '#d97706';
const PURPLE = '#7048e8';
const RED = '#c92a2a';
const S = 1.5;
const svgW = Math.round((16 + WIDTH_PX + 240) * S);
const LEGEND_TOP = 118;
const svgH = Math.round(LEGEND_TOP + plan.heightPx * S + 24);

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
    if (p.kind === 'columnText') {
      out += `<text x="${p.xPx.toFixed(1)}" y="${(p.yPx + 10).toFixed(1)}" font-family="monospace" font-size="12" fill="${INK}">${esc(p.text)}</text>`;
    }
  }
  return out;
}

// ---- слои документа ----

// 1) полосы упаковки (синие) + границы полос
let bandsSvg = '';
for (const u of units) {
  bandsSvg += `<rect x="0" y="${f1(u.slotTop)}" width="${WIDTH_PX}" height="${f1(u.slotBottom - u.slotTop)}" fill="rgba(43,108,176,0.10)" stroke="${BLUE}" stroke-width="1.2"/>`;
}
for (let i = 1; i < rowOffsets.length; i += 1) {
  bandsSvg += `<line x1="0" y1="${f1(rowOffsets[i])}" x2="${WIDTH_PX}" y2="${f1(rowOffsets[i])}" stroke="${BLUE}" stroke-width="1.4"/>`;
}

// 2) «пустое место»: верх документа + низ под последней рамкой
let emptySvg = '';
{
  emptySvg +=
    `<rect x="0" y="0" width="${WIDTH_PX}" height="${f1(rowOffsets[0])}" fill="url(#hatch)"/>` +
    `<text x="${WIDTH_PX / 2}" y="${f1(rowOffsets[0] / 2 + 4)}" text-anchor="middle" font-size="12" fill="${MUTED}">пустое место — лонг-тап создаёт текст-строку</text>`;
  const lastF = frames[frames.length - 1];
  const tailY = lastF.yPx + lastF.heightPx;
  const tailH = plan.heightPx - tailY;
  if (tailH > 6) {
    emptySvg +=
      `<rect x="0" y="${f1(tailY)}" width="${WIDTH_PX}" height="${f1(tailH)}" fill="url(#hatch)"/>` +
      `<text x="${WIDTH_PX / 2}" y="${f1(tailY + tailH / 2 + 4)}" text-anchor="middle" font-size="12" fill="${MUTED}">хвост последней полосы — тоже «пустое место»</text>`;
  }
}

// 3) обвес (фиолетовые зоны между рамкой и контентом) + границы контента
let obvesSvg = '';
let obvesLabels = '';
for (const u of units) {
  const f = u.frame;
  // верхний обвес
  obvesSvg += `<rect x="${f1(f.xPx)}" y="${f1(f.yPx)}" width="${f1(f.widthPx)}" height="${f1(u.cTop - f.yPx)}" fill="rgba(112,72,232,0.14)"/>`;
  obvesSvg += `<line x1="${f1(f.xPx)}" y1="${f1(u.cTop)}" x2="${f1(f.xPx + f.widthPx)}" y2="${f1(u.cTop)}" stroke="${PURPLE}" stroke-width="1.3" stroke-dasharray="6 3"/>`;
  // нижний обвес
  obvesSvg += `<rect x="${f1(f.xPx)}" y="${f1(u.cBottom)}" width="${f1(f.widthPx)}" height="${f1(f.yPx + f.heightPx - u.cBottom)}" fill="rgba(112,72,232,0.14)"/>`;
  obvesSvg += `<line x1="${f1(f.xPx)}" y1="${f1(u.cBottom)}" x2="${f1(f.xPx + f.widthPx)}" y2="${f1(u.cBottom)}" stroke="${PURPLE}" stroke-width="1.3" stroke-dasharray="6 3"/>`;

  const lx = f.xPx + 10;
  const fr = f.xPx + f.widthPx;
  const midTop = f.yPx + (u.cTop - f.yPx) / 2 + 4;
  if (u.isText) {
    obvesLabels +=
      `<text x="${f1(lx)}" y="${f1(midTop)}" font-size="10.5" fill="${PURPLE}">ОБВЕС СВЕРХУ ${(u.cTop - f.yPx).toFixed(0)}px — паддинг текста</text>` +
      `<text x="${f1(fr - 8)}" y="${f1(u.cTop - 4)}" text-anchor="end" font-size="10.5" fill="${PURPLE}">верх контента: блок переноса</text>` +
      `<text x="${f1(lx)}" y="${f1(u.cBottom + (f.yPx + f.heightPx - u.cBottom) / 2 + 4)}" font-size="10.5" fill="${PURPLE}">ОБВЕС СНИЗУ ${(f.yPx + f.heightPx - u.cBottom).toFixed(0)}px — паддинг текста</text>` +
      `<text x="${f1(fr - 8)}" y="${f1(u.cBottom - 4)}" text-anchor="end" font-size="10.5" fill="${PURPLE}">низ контента: блок переноса</text>`;
  } else {
    obvesLabels +=
      `<text x="${f1(lx)}" y="${f1(midTop)}" font-size="10.5" fill="${PURPLE}">ОБВЕС СВЕРХУ ${(u.cTop - f.yPx).toFixed(0)}px — паддинг над глифами цифр</text>` +
      `<text x="${f1(lx)}" y="${f1(u.cBottom + (f.yPx + f.heightPx - u.cBottom) / 2 + 4)}" font-size="10.5" fill="${PURPLE}">ОБВЕС СНИЗУ ${(f.yPx + f.heightPx - u.cBottom).toFixed(0)}px = паддинг 12 + запас оценки хвоста стопки текстов</text>`;
  }
  // хвост полосы под рамкой — правая дорожка (слева в этой полосе живёт подпись обвеса таба)
  const tail = u.slotBottom - f.yPx - f.heightPx;
  if (tail > 2) {
    obvesLabels += `<text x="${f1(f.xPx + f.widthPx - 8)}" y="${f1(f.yPx + f.heightPx + tail / 2 + 4)}" text-anchor="end" font-size="11" fill="${RED}" font-weight="bold">ХВОСТ ПОЛОСЫ ${tail.toFixed(1)}px — полоса есть, РАМКИ НЕТ</text>`;
  }
}

// 4) пунктирные рамки (оранжевые) — поверх обвеса
let framesSvg = '';
for (const f of frames) {
  framesSvg += `<rect x="${f1(f.xPx)}" y="${f1(f.yPx)}" width="${f1(f.widthPx)}" height="${f1(f.heightPx)}" fill="none" stroke="${ORANGE}" stroke-width="1.8" stroke-dasharray="4 4"/>`;
}

// 5) стык полос (красный) + подписи полос/рамок в правом поле
let seamSvg = '';
{
  const seam = rowOffsets[1];
  seamSvg += `<line x1="0" y1="${f1(seam)}" x2="${WIDTH_PX}" y2="${f1(seam)}" stroke="${RED}" stroke-width="1.4" stroke-dasharray="8 4"/>`;
  seamSvg += `<text x="${WIDTH_PX + 10}" y="117" font-size="11" fill="${RED}" font-weight="bold">↑ СТЫК ПОЛОС 0/1: y=${f1(seam)}</text>`;
  seamSvg += `<text x="${WIDTH_PX + 10}" y="132" font-size="10.5" fill="${RED}">пунктир таба на ${f1(seam - frames[1].yPx)}px ВЫШЕ стыка</text>`;
  seamSvg += `<text x="${WIDTH_PX + 10}" y="${f1(frames[1].yPx + 8)}" font-size="10.5" fill="${PURPLE}">↑ верх контента таба = верх глифа цифры</text>`;
  seamSvg += `<text x="${WIDTH_PX + 10}" y="${f1(units[1].cBottom + 15)}" font-size="10.5" fill="${PURPLE}">↓ низ контента таба: стопка текстов</text>`;
  seamSvg += `<text x="${WIDTH_PX + 10}" y="64" font-size="10.5" fill="${BLUE}">полоса 0: текст [${f1(units[0].slotTop)}..${f1(units[0].slotBottom)}]</text>`;
  seamSvg += `<text x="${WIDTH_PX + 10}" y="78" font-size="10.5" fill="${ORANGE}">рамка 0: [${f1(frames[0].yPx)}..${f1(frames[0].yPx + frames[0].heightPx)}]</text>`;
  seamSvg += `<text x="${WIDTH_PX + 10}" y="158" font-size="10.5" fill="${BLUE}">полоса 1: таб [${f1(units[1].slotTop)}..${f1(units[1].slotBottom)}]</text>`;
  seamSvg += `<text x="${WIDTH_PX + 10}" y="172" font-size="10.5" fill="${ORANGE}">рамка 1: [${f1(frames[1].yPx)}..${f1(frames[1].yPx + frames[1].heightPx)}] ↑${f1(units[1].slotTop - frames[1].yPx)}px над полосой</text>`;
}

// ---- легенда ----

const legendItem = (x, y, swatch, text) =>
  swatch(x, y) +
  `<text x="${x + 34}" y="${y + 10}" font-size="12.5" fill="#333">${esc(text)}</text>`;
const swBand = (x, y) =>
  `<rect x="${x}" y="${y}" width="26" height="13" fill="rgba(43,108,176,0.10)" stroke="${BLUE}" stroke-width="1.2"/>`;
const swFrame = (x, y) =>
  `<rect x="${x}" y="${y}" width="26" height="13" fill="none" stroke="${ORANGE}" stroke-width="1.8" stroke-dasharray="4 4"/>`;
const swObves = (x, y) =>
  `<rect x="${x}" y="${y}" width="26" height="13" fill="rgba(112,72,232,0.14)" stroke="${PURPLE}" stroke-width="1" stroke-dasharray="6 3"/>`;
const swSeam = (x, y) =>
  `<line x1="${x}" y1="${y + 6}" x2="${x + 26}" y2="${y + 6}" stroke="${RED}" stroke-width="1.4" stroke-dasharray="8 4"/>`;
const swEmpty = (x, y) => `<rect x="${x}" y="${y}" width="26" height="13" fill="url(#hatch)"/>`;

const legendSvg =
  legendItem(
    16 * S,
    44,
    swBand,
    'полоса строки в СТАРОЙ упаковке — [rowOffsetsPx[i], rowOffsetsPx[i+1]), вся ширина; стыки вплотную (снимок до «рамка-якорь»)',
  ) +
  legendItem(16 * S + 800, 44, swFrame, 'пунктирная рамка rowBandFrame — контент ± 12px') +
  legendItem(
    16 * S,
    64,
    swObves,
    'ОБВЕС: зона рамка↔контент (паддинг 12 ± глифы цифр 6) + границы контента (фиолетовый пунктир)',
  ) +
  legendItem(
    16 * S + 800,
    64,
    swSeam,
    'стык полос СТАРОЙ упаковки — проходит по чужой рамке (устранено рефакторингом)',
  ) +
  legendItem(16 * S, 84, swEmpty, 'пустое место — лонг-тап создаёт текст-строку');

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}">
<defs>
<pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
<line x1="0" y1="0" x2="0" y2="6" stroke="#c9c2b2" stroke-width="1.4"/>
</pattern>
</defs>
<rect width="100%" height="100%" fill="#faf8f3"/>
<text x="${(16 * S).toFixed(0)}" y="22" font-family="Roboto, sans-serif" font-size="15" fill="#333">«Полоса упаковки» vs «пунктирная рамка» vs ОБВЕС строки — СНИМОК ДО рефакторинга «рамка-якорь» (1 текст + 1 таб)</text>
${legendSvg}
<g transform="translate(${(16 * S).toFixed(0)},${LEGEND_TOP})">
<rect x="0" y="0" width="${(WIDTH_PX * S).toFixed(0)}" height="${(plan.heightPx * S).toFixed(1)}" fill="#f6f2e8"/>
<g transform="scale(${S})">${emptySvg}${bandsSvg}${obvesSvg}${framesSvg}${seamSvg}${units.map(contentSvg).join('')}${obvesLabels}</g>
</g>
</svg>`;

writeFileSync(`${here}/obves.svg`, svg);
console.log(`\nSVG → ${here}/obves.svg (${svgW}x${svgH})`);
console.log(`расхождений: ${crossCount} из ${frames.length} рамок пересекают границы полос`);
