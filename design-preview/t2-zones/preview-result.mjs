/**
 * Превью «РЕЗУЛЬТАТ» к ТЗ «Выравнивание полосы упаковки и рамки» (этап 7,
 * §11.3 гибрид «рамка-якорь», шаг 5):
 *   - РАМКИ не двигаются (вид Т1 сохранён);
 *   - ЯЧЕЙКИ партиции читаются из РЕАЛЬНОЙ таблицы plan.rowOffsetsPx
 *     (семантика «рамка-якорь»: верх ячейки i = верх рамки юнита i);
 *   - ПОЛОСА строки (захват Т2) = union вертикалей её рамок
 *     (многосистемная таб-строка — одна полоса по крайним рамкам систем);
 *   - СТЫКОВ-ВПРИТЫКУ РАМОК нет: зазоры между полосами и края документа —
 *     зона «СОЗДАТЬ» (лонг-тап создаёт текст-строку).
 *
 * ВСТРОЕННЫЕ СВЕРКИ (генератор падает при расхождении):
 *   1. «верх ячейки i (план) == верх рамки строки i (факты)» — на всех
 *      строках; для строки 0 — исключение №28 из докстринга yPx: ячейка
 *      всегда от documentTopPaddingPx, рамка таб-первой строки —
 *      задокументированный residual (padPx + digitGlyphHalfPx выше).
 *   2. ЭТАЛОН §11.5 ТЗ (фикстура N захардкожена): полосы [32..92]/[95..213.8],
 *      «СОЗДАТЬ» [0..32]/[92..95]/[213.8..225.8], heightPx 225.8.
 *
 * МЕТРИКА — честная: рамки сверяются с границами ЯЧЕЕК РЕАЛЬНОЙ таблицы
 * rowOffsetsPx (не с полосой, построенной из самих рамок — такое сравнение
 * давало «0 из N» по построению).
 *
 * Фикстура: ровно 1 текст-строка + 1 таб-строка (1 система) — та же, что в
 * preview-obves.mjs, чтобы картинки были сравнимы 1:1.
 * Размечает НАСТОЯЩИЙ buildNotebookDrawPlan (скомпилированный tsc в gen/):
 *   СИНЯЯ ЗАЛИВКА  — полоса строки (union рамок), вся ширина дока;
 *   ТОНКАЯ СИНЯЯ   — стык ячеек rowOffsetsPx (= верх рамки следующей строки);
 *   ОРАНЖ. ПУНКТИР — рамка rowBandFrame: контент ± padPx (12px). НЕ двигается.
 *   ФИОЛЕТ. ПУНКТИР— границы КОНТЕНТА строки; фиолет. заливка — паддинг
 *                    внутри рамки (обвес всегда внутри полосы).
 *   ШТРИХОВКА+КРАСН— зоны «СОЗДАТЬ»: верх документа, зазор между полосами,
 *                    низ документа.
 *
 * Запуск:  node design-preview/t2-zones/preview-result.mjs [genDir]
 * Выход:   design-preview/t2-zones/result.svg (+ PNG через rsvg-convert)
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

// ---------- фикстура: 1 текст + 1 таб (1 система) — как в preview-obves.mjs ----------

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
  id: 'result-preview',
  name: 'Превью результата',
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
const ADVANCE_PX = 9.6;
const measurer = { measureTextWidthPx: (t) => t.length * 9.4 };

const widthChars = layoutTargetWidthChars(WIDTH_PX, ADVANCE_PX, theme);
const layout = layoutNotebook(nb, { widthChars });
// rowHandles: true — рамки/ручки/таблица нужны для разметки и сверок (гейт правки)
const plan = buildNotebookDrawPlan(nb, layout, {
  theme,
  advancePx: ADVANCE_PX,
  widthPx: WIDTH_PX,
  measurer,
  rowHandles: true,
});

// ---------- рамки фактов ----------

const PAD = theme.rowFrame.padPx; // 12
const DIGIT_HALF = theme.rowFrame.digitGlyphHalfPx; // 6
const EPS = 0.05; // допуск сверки (отчёт округляет до 0,1)

const die = (msg) => {
  console.error(`\nСВЕРКА ПРОВАЛЕНА — генератор остановлен: ${msg}`);
  process.exit(1);
};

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

// ---------- ЯЧЕЙКИ: strips читаются из РЕАЛЬНОЙ таблицы rowOffsetsPx ----------

const offsets = plan.rowOffsetsPx;
if (offsets.length !== plan.rowLineIds.length + 1) {
  die(`длина rowOffsetsPx (${offsets.length}) != rowCount + 1 (${plan.rowLineIds.length + 1})`);
}
if (Math.abs(offsets[0] - theme.documentTopPaddingPx) > EPS) {
  die(
    `rowOffsetsPx[0] = ${offsets[0].toFixed(1)} != documentTopPaddingPx ${theme.documentTopPaddingPx}`,
  );
}
if (Math.abs(offsets[offsets.length - 1] - plan.heightPx) > EPS) {
  die(
    `последний офсет ${offsets[offsets.length - 1].toFixed(1)} != heightPx ${plan.heightPx.toFixed(1)}`,
  );
}
for (let i = 1; i < offsets.length; i += 1) {
  if (!(offsets[i] > offsets[i - 1])) {
    die(
      `партиция нестрого возрастает в точке ${i}: ${offsets[i - 1].toFixed(1)} -> ${offsets[i].toFixed(1)}`,
    );
  }
}

const strips = plan.rowLineIds.map((lineId, i) => {
  const flist = (frameByLine.get(lineId) ?? []).slice().sort((a, b) => a.yPx - b.yPx);
  if (flist.length === 0) {
    die(
      `строка ${i} (${lineId}) без рамки rowBandFrame — план построен без правочного гейта rowHandles?`,
    );
  }
  return {
    lineId,
    rowIdx: i,
    // ячейка — из РЕАЛЬНОЙ таблицы (не из рамок):
    cellTop: offsets[i],
    cellBottom: i + 1 < offsets.length ? offsets[i + 1] : plan.heightPx,
    // полоса/захват — union вертикалей рамок строки (крайние рамки систем):
    bandTop: Math.min(...flist.map((f) => f.yPx)),
    bandBottom: Math.max(...flist.map((f) => f.yPx + f.heightPx)),
    frameCount: flist.length,
    frames: flist,
  };
});

// ---------- СВЕРКА «верх ячейки i (план) == верх рамки строки i (факты)» ----------

let residualNote = null;
for (const s of strips) {
  const anchorTop = s.frames[0].yPx;
  if (s.rowIdx === 0) {
    // №28: первая ячейка всегда от documentTopPaddingPx. Рамка текст-первой
    // строки совпадает с ней; рамка таб-первой — задокументированный residual
    // (докстринг yPx): padPx + digitGlyphHalfPx = 18px выше ячейки.
    if (Math.abs(anchorTop - s.cellTop) <= EPS) continue;
    const expectedTabAnchor = s.cellTop - PAD - DIGIT_HALF;
    if (Math.abs(anchorTop - expectedTabAnchor) <= EPS) {
      residualNote = `строка 0 — таб-первая: верх рамки на ${(s.cellTop - anchorTop).toFixed(1)}px выше ячейки (задокументированный residual верха документа, docstring yPx)`;
      continue;
    }
    die(
      `верх ячейки 0 (${s.cellTop.toFixed(1)}) не совпал ни с documentTopPaddingPx (рамка ${anchorTop.toFixed(1)}), ` +
        `ни с задокументированным residual таб-первой строки (${expectedTabAnchor.toFixed(1)})`,
    );
    continue;
  }
  if (Math.abs(anchorTop - s.cellTop) > EPS) {
    die(
      `верх ячейки ${s.rowIdx} (план rowOffsetsPx[${s.rowIdx}] = ${s.cellTop.toFixed(1)}) != ` +
        `верх рамки строки (факты = ${anchorTop.toFixed(1)})`,
    );
  }
}

// Контроль партиции против union рамок (для отчёта; падаем уже выше):
let planVsUnionMismatches = 0;
for (const s of strips) {
  if (Math.abs(s.cellTop - s.bandTop) > EPS && !(s.rowIdx === 0 && residualNote !== null)) {
    planVsUnionMismatches += 1;
  }
}

// ---------- контентные границы (для фиолетового «обвеса») ----------

const units = [];
plan.rowLineIds.forEach((lineId, rowIdx) => {
  const line = nb.lines.find((l) => l.id === lineId);
  const f = frameByLine.get(lineId)[0];
  if (line.kind === 'text') {
    const rows = plan.primitives.filter((p) => p.kind === 'textRow' && p.lineId === lineId);
    units.push({
      lineId,
      isText: true,
      rowIdx,
      frame: f,
      cTop: Math.min(...rows.map((r) => r.yPx)),
      cBottom: Math.max(...rows.map((r) => r.yPx)) + theme.fonts.textLine.lineHeight,
    });
    return;
  }
  const inSys = (p) => p.lineId === lineId && p.systemIndex === 0;
  const strings = plan.primitives.filter((p) => p.kind === 'stringLine' && inSys(p));
  const digits = plan.primitives.filter((p) => p.kind === 'fretDigit' && inSys(p));
  const colTexts = plan.primitives.filter((p) => p.kind === 'columnText' && inSys(p));
  units.push({
    lineId,
    isText: false,
    rowIdx,
    frame: f,
    cTop: Math.min(...digits.map((d) => d.yPx - DIGIT_HALF), ...strings.map((s) => s.yPx)),
    cBottom: Math.max(
      ...digits.map((d) => d.yPx + DIGIT_HALF),
      ...strings.map((s) => s.yPx),
      ...colTexts.map((t) => t.yPx + theme.fonts.columnText.fontSize),
    ),
  });
});

// ---------- Зоны «СОЗДАТЬ»: край верха, зазоры МЕЖДУ полосами, хвост под последней ----------
// (внутрисистемный зазор многосистемной таб-строки — часть полосы, §11.3 п.5)

const createZones = [];
if (strips[0].bandTop > EPS)
  createZones.push({ top: 0, bottom: strips[0].bandTop, label: 'верх документа' });
for (let i = 0; i + 1 < strips.length; i += 1) {
  const gap = strips[i + 1].bandTop - strips[i].bandBottom;
  if (gap > EPS) {
    createZones.push({
      top: strips[i].bandBottom,
      bottom: strips[i + 1].bandTop,
      label: `зазор рамок ${i}/${i + 1}`,
    });
  }
}
const docBottom = plan.heightPx;
if (docBottom - strips[strips.length - 1].bandBottom > EPS) {
  createZones.push({
    top: strips[strips.length - 1].bandBottom,
    bottom: docBottom,
    label: 'низ документа',
  });
}

// ---------- МЕТРИКА (честная): рамки vs границы ЯЧЕЕК РЕАЛЬНОЙ таблицы ----------

let crossCount = 0;
const crossings = [];
for (const s of strips) {
  for (const f of s.frames) {
    const outTop = Math.max(0, s.cellTop - f.yPx);
    const outBottom = Math.max(0, f.yPx + f.heightPx - s.cellBottom);
    if (outTop > EPS || outBottom > EPS) {
      crossCount += 1;
      crossings.push({ rowIdx: s.rowIdx, outTop, outBottom });
    }
  }
}

// ---------- СВЕРКА С ЭТАЛОНОМ §11.5 ТЗ (фикстура N захардкожена) ----------

const REFERENCE = {
  heightPx: 225.8,
  bands: [
    [32.0, 92.0],
    [95.0, 213.8],
  ],
  create: [
    [0.0, 32.0],
    [92.0, 95.0],
    [213.8, 225.8],
  ],
};
const near = (a, b) => Math.abs(a - b) <= EPS;
const refViolations = [];
if (!near(plan.heightPx, REFERENCE.heightPx)) {
  refViolations.push(`heightPx ${plan.heightPx.toFixed(1)} != эталон ${REFERENCE.heightPx}`);
}
strips.forEach((s, i) => {
  const [rTop, rBottom] = REFERENCE.bands[i] ?? [NaN, NaN];
  if (!near(s.bandTop, rTop) || !near(s.bandBottom, rBottom)) {
    refViolations.push(
      `полоса ${i} [${s.bandTop.toFixed(1)}..${s.bandBottom.toFixed(1)}] != эталон [${rTop}..${rBottom}]`,
    );
  }
});
if (strips.length !== REFERENCE.bands.length) {
  refViolations.push(`строк ${strips.length} != эталонных ${REFERENCE.bands.length}`);
}
if (createZones.length !== REFERENCE.create.length) {
  refViolations.push(`зон «СОЗДАТЬ» ${createZones.length} != эталонных ${REFERENCE.create.length}`);
} else {
  createZones.forEach((z, i) => {
    const [rTop, rBottom] = REFERENCE.create[i];
    if (!near(z.top, rTop) || !near(z.bottom, rBottom)) {
      refViolations.push(
        `«СОЗДАТЬ» [${z.top.toFixed(1)}..${z.bottom.toFixed(1)}] != эталон [${rTop}..${rBottom}]`,
      );
    }
  });
}
if (refViolations.length > 0) {
  die(`отчёт разошёлся с эталоном §11.5 ТЗ (допуск ${EPS}):\n  - ${refViolations.join('\n  - ')}`);
}

// ---------- отчёт stdout ----------

const f1 = (x) => x.toFixed(1);
console.log(
  `документ: heightPx=${f1(plan.heightPx)}  widthPx=${WIDTH_PX}  padPx=${PAD}  minGapPx=${theme.rowFrame.minGapPx}`,
);
console.log(
  `строк ленты: ${plan.rowLineIds.length}, рамок: ${frames.length}, ручек: ${plan.rowHandles.length}`,
);
if (residualNote !== null) console.log(`residual: ${residualNote}`);

console.log('\n=== ЯЧЕЙКИ — партиция rowOffsetsPx (РЕАЛЬНАЯ таблица, «рамка-якорь») ===');
for (const s of strips) {
  const kind = units.find((u) => u.lineId === s.lineId).isText ? 'текст' : 'таб';
  const anchorTop = s.frames[0].yPx;
  console.log(
    `ячейка ${s.rowIdx} (${kind}) lineId=${s.lineId}: y [${f1(s.cellTop)} .. ${f1(s.cellBottom)}]  h=${f1(s.cellBottom - s.cellTop)}`,
  );
  console.log(
    `  сверка «верх ячейки (план) == верх рамки (факты)»: ${f1(s.cellTop)} == ${f1(anchorTop)} ${Math.abs(s.cellTop - anchorTop) <= EPS ? '✓' : '✗'}`,
  );
}

console.log('\n=== ПОЛОСА = union рамок (вертикаль захвата Т2) ===');
for (const s of strips) {
  const kind = units.find((u) => u.lineId === s.lineId).isText ? 'текст' : 'таб';
  console.log(
    `\nполоса ${s.rowIdx} (${kind}): y [${f1(s.bandTop)} .. ${f1(s.bandBottom)}]  h=${f1(s.bandBottom - s.bandTop)}  (рамок в строке: ${s.frameCount}, вся ширина дока)`,
  );
  // посистемная таблица: каждая система — рамкой внутри ОДНОЙ ячейки строки
  s.frames.forEach((f, k) => {
    const inside =
      f.yPx >= s.cellTop - EPS && f.yPx + f.heightPx <= s.cellBottom + EPS
        ? '✓ внутри ячейки'
        : '✗ ВНЕ ячейки';
    const label = s.frameCount > 1 ? `система ${k}` : `система ${k} (единственная)`;
    console.log(
      `  ${label}: рамка y [${f1(f.yPx)} .. ${f1(f.yPx + f.heightPx)}]  x [${f1(f.xPx)} .. ${f1(f.xPx + f.widthPx)}]  — ${inside}`,
    );
  });
  if (s.frameCount > 1) {
    const internalGaps = [];
    for (let k = 0; k + 1 < s.frames.length; k += 1) {
      internalGaps.push(f1(s.frames[k + 1].yPx - (s.frames[k].yPx + s.frames[k].heightPx)));
    }
    console.log(
      `  внутриполосные зазоры систем: ${internalGaps.join('px, ')}px — часть полосы, НЕ «СОЗДАТЬ» (§11.3 п.5)`,
    );
  }
}

console.log('\n=== ЗОНЫ «СОЗДАТЬ» (лонг-тап создаёт текст-строку) ===');
for (const z of createZones) {
  console.log(`  ${z.label}: y [${f1(z.top)} .. ${f1(z.bottom)}]  h=${f1(z.bottom - z.top)}`);
}

console.log(
  `\nСТЫКИ ЯЧЕЕК: граница ячейки rowOffsetsPx[i] = верх рамки строки i (рамка-якорь) — стык идёт по СВОЕЙ рамке, не по чужой.`,
);
console.log(
  `СВЕРКА «план vs union рамок»: расхождений ${planVsUnionMismatches} (верх ячейки == верх полосы-union на всех строках).`,
);
console.log(`ЗАХВАТ Т2: строго по полосе/рамке — «внутри полосы» ≡ «внутри рамки» по вертикали.`);
console.log(
  `ИТОГ: рамок, пересекающих границы ЯЧЕЕК (реальная таблица rowOffsetsPx): ${crossCount} из ${frames.length} (цель — 0)`,
);
console.log(
  `ЭТАЛОН §11.5: полосы и «СОЗДАТЬ» совпали покоординатно (допуск ${EPS}px) ✓; высота документа ${f1(plan.heightPx)} сохранена.`,
);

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
    if (p.lineId !== u.lineId || p.systemIndex !== 0) continue;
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

// 1) зоны «СОЗДАТЬ» (штриховка + красные подписи)
let createSvg = '';
let createLabels = '';
for (const z of createZones) {
  createSvg += `<rect x="0" y="${f1(z.top)}" width="${WIDTH_PX}" height="${f1(z.bottom - z.top)}" fill="url(#hatch)"/>`;
  const mid = (z.top + z.bottom) / 2;
  if (z.bottom - z.top >= 18) {
    createLabels += `<text x="${WIDTH_PX / 2}" y="${f1(mid + 4)}" text-anchor="middle" font-size="12" fill="${RED}">СОЗДАТЬ (${z.label}, ${f1(z.bottom - z.top)}px) — лонг-тап создаёт текст-строку</text>`;
  } else {
    // узкий зазор: маркер-кружок + выноска в правое поле
    createSvg += `<circle cx="${WIDTH_PX - 26}" cy="${f1(mid)}" r="5" fill="none" stroke="${RED}" stroke-width="1.3"/>`;
    createLabels += `<line x1="${WIDTH_PX - 21}" y1="${f1(mid)}" x2="${WIDTH_PX + 6}" y2="${f1(mid)}" stroke="${RED}" stroke-width="1" stroke-dasharray="3 2"/>`;
    createLabels += `<text x="${WIDTH_PX + 10}" y="${f1(mid + 4)}" font-size="10.5" fill="${RED}" font-weight="bold">СОЗДАТЬ: ${z.label} ${f1(z.top)}..${f1(z.bottom)} (${f1(z.bottom - z.top)}px) — лонг-тап создаёт текст-строку</text>`;
  }
}

// 2) полосы (union рамок, вся ширина) + стыки ячеек rowOffsetsPx + подписи
let bandsSvg = '';
for (const s of strips) {
  bandsSvg += `<rect x="0" y="${f1(s.bandTop)}" width="${WIDTH_PX}" height="${f1(s.bandBottom - s.bandTop)}" fill="rgba(43,108,176,0.10)" stroke="${BLUE}" stroke-width="1.2"/>`;
  bandsSvg += `<text x="8" y="${f1(s.bandTop + 15)}" font-size="11.5" fill="${BLUE}" font-weight="bold">ПОЛОСА ${s.rowIdx} = union рамок: y [${f1(s.bandTop)} .. ${f1(s.bandBottom)}] · ячейка [${f1(s.cellTop)} .. ${f1(s.cellBottom)}]</text>`;
  if (s.rowIdx > 0) {
    // стык ячеек = верх рамки строки (рамка-якорь): тонкая линия по таблице
    bandsSvg += `<line x1="0" y1="${f1(s.cellTop)}" x2="${WIDTH_PX}" y2="${f1(s.cellTop)}" stroke="${BLUE}" stroke-width="1" stroke-dasharray="2 3" opacity="0.9"/>`;
  }
}

// 3) паддинг/контент (фиолетовый) — внутри рамок
let obvesSvg = '';
let obvesLabels = '';
for (const u of units) {
  const f = u.frame;
  obvesSvg += `<rect x="${f1(f.xPx)}" y="${f1(f.yPx)}" width="${f1(f.widthPx)}" height="${f1(u.cTop - f.yPx)}" fill="rgba(112,72,232,0.14)"/>`;
  obvesSvg += `<line x1="${f1(f.xPx)}" y1="${f1(u.cTop)}" x2="${f1(f.xPx + f.widthPx)}" y2="${f1(u.cTop)}" stroke="${PURPLE}" stroke-width="1.3" stroke-dasharray="6 3"/>`;
  obvesSvg += `<rect x="${f1(f.xPx)}" y="${f1(u.cBottom)}" width="${f1(f.widthPx)}" height="${f1(f.yPx + f.heightPx - u.cBottom)}" fill="rgba(112,72,232,0.14)"/>`;
  obvesSvg += `<line x1="${f1(f.xPx)}" y1="${f1(u.cBottom)}" x2="${f1(f.xPx + f.widthPx)}" y2="${f1(u.cBottom)}" stroke="${PURPLE}" stroke-width="1.3" stroke-dasharray="6 3"/>`;
  if (!u.isText) {
    const lx = f.xPx + 10;
    obvesLabels +=
      `<text x="${f1(lx)}" y="${f1(f.yPx + (u.cTop - f.yPx) / 2 + 4)}" font-size="10.5" fill="${PURPLE}">паддинг ${(u.cTop - f.yPx).toFixed(0)}px над глифами цифр — внутри рамки</text>` +
      `<text x="${f1(lx)}" y="${f1(u.cBottom + (f.yPx + f.heightPx - u.cBottom) / 2 + 4)}" font-size="10.5" fill="${PURPLE}">паддинг ${(f.yPx + f.heightPx - u.cBottom).toFixed(0)}px = 12 + запас хвоста стопки текстов — внутри рамки</text>`;
  }
}

// 4) пунктирные рамки (оранжевые) — на месте, не двигаются
let framesSvg = '';
for (const f of frames) {
  framesSvg += `<rect x="${f1(f.xPx)}" y="${f1(f.yPx)}" width="${f1(f.widthPx)}" height="${f1(f.heightPx)}" fill="none" stroke="${ORANGE}" stroke-width="1.8" stroke-dasharray="4 4"/>`;
}

// 5) подписи в правом поле
let marginSvg = '';
{
  const u0 = units[0];
  const u1 = units[1];
  const s0 = strips[0];
  const s1 = strips[1];
  marginSvg += `<text x="${WIDTH_PX + 10}" y="64" font-size="10.5" fill="${BLUE}">полоса 0 (union): [${f1(s0.bandTop)}..${f1(s0.bandBottom)}]</text>`;
  marginSvg += `<text x="${WIDTH_PX + 10}" y="78" font-size="10.5" fill="${MUTED}">ячейка 0 (rowOffsetsPx): [${f1(s0.cellTop)}..${f1(s0.cellBottom)}]</text>`;
  marginSvg += `<text x="${WIDTH_PX + 10}" y="92" font-size="10.5" fill="${ORANGE}">рамка 0: [${f1(frames[0].yPx)}..${f1(frames[0].yPx + frames[0].heightPx)}] — на месте</text>`;
  marginSvg += `<text x="${WIDTH_PX + 10}" y="158" font-size="10.5" fill="${BLUE}">полоса 1 (union): [${f1(s1.bandTop)}..${f1(s1.bandBottom)}]</text>`;
  marginSvg += `<text x="${WIDTH_PX + 10}" y="172" font-size="10.5" fill="${MUTED}">ячейка 1 (rowOffsetsPx): [${f1(s1.cellTop)}..${f1(s1.cellBottom)}]</text>`;
  marginSvg += `<text x="${WIDTH_PX + 10}" y="186" font-size="10.5" fill="${ORANGE}">рамка 1: [${f1(frames[1].yPx)}..${f1(frames[1].yPx + frames[1].heightPx)}] — на месте</text>`;
  marginSvg += `<text x="${WIDTH_PX + 10}" y="${f1(s1.cellTop + 4)}" font-size="10.5" fill="${BLUE}" font-weight="bold">↑ стык ячеек rowOffsetsPx[1] = ${f1(s1.cellTop)} — верх СВОЕЙ рамки</text>`;
  marginSvg += `<text x="${WIDTH_PX + 10}" y="${f1(docBottom + 16)}" font-size="10.5" fill="${RED}">хвост ячейки 1 (${f1(docBottom - s1.bandBottom)}px) → «СОЗДАТЬ»</text>`;
  marginSvg += `<text x="${WIDTH_PX + 10}" y="${f1(u0.cBottom + 15)}" font-size="10.5" fill="${PURPLE}">низ контента текста: блок переноса</text>`;
  marginSvg += `<text x="${WIDTH_PX + 10}" y="${f1(u1.cBottom + 15)}" font-size="10.5" fill="${PURPLE}">низ контента таба: стопка текстов</text>`;
  marginSvg += `<text x="${WIDTH_PX + 10}" y="${f1(u1.cTop - 4)}" font-size="10.5" fill="${PURPLE}">верх контента таба = верх глифа цифры</text>`;
}

// ---- легенда ----

const legendItem = (x, y, swatch, text) =>
  swatch(x, y) +
  `<text x="${x + 34}" y="${y + 10}" font-size="12.5" fill="#333">${esc(text)}</text>`;
const swBand = (x, y) =>
  `<rect x="${x}" y="${y}" width="26" height="13" fill="rgba(43,108,176,0.10)" stroke="${BLUE}" stroke-width="1.2"/>`;
const swBound = (x, y) =>
  `<line x1="${x}" y1="${y + 6}" x2="${x + 26}" y2="${y + 6}" stroke="${BLUE}" stroke-width="1" stroke-dasharray="2 3"/>`;
const swFrame = (x, y) =>
  `<rect x="${x}" y="${y}" width="26" height="13" fill="none" stroke="${ORANGE}" stroke-width="1.8" stroke-dasharray="4 4"/>`;
const swObves = (x, y) =>
  `<rect x="${x}" y="${y}" width="26" height="13" fill="rgba(112,72,232,0.14)" stroke="${PURPLE}" stroke-width="1" stroke-dasharray="6 3"/>`;
const swCreate = (x, y) =>
  `<rect x="${x}" y="${y}" width="26" height="13" fill="url(#hatch)" stroke="${RED}" stroke-width="1"/>`;

const legendSvg =
  legendItem(
    16 * S,
    44,
    swBand,
    'полоса строки (захват Т2) = union рамок строки, вся ширина; между полосами зазор',
  ) +
  legendItem(
    16 * S + 800,
    44,
    swFrame,
    'пунктирная рамка rowBandFrame — НЕ двигается (вид Т1 сохранён)',
  ) +
  legendItem(
    16 * S,
    64,
    swBound,
    'стык ячеек rowOffsetsPx — верх рамки следующей строки («рамка-якорь», не чужая)',
  ) +
  legendItem(
    16 * S + 800,
    64,
    swObves,
    'паддинг внутри рамки (±12 ± глифы) — всегда внутри полосы',
  ) +
  legendItem(
    16 * S,
    84,
    swCreate,
    'зоны «СОЗДАТЬ»: край документа и зазор между полосами — лонг-тап создаёт текст-строку',
  );

const svg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${svgW} ${svgH}" width="${svgW}" height="${svgH}">
<defs>
<pattern id="hatch" width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
<line x1="0" y1="0" x2="0" y2="6" stroke="#c9c2b2" stroke-width="1.4"/>
</pattern>
</defs>
<rect width="100%" height="100%" fill="#faf8f3"/>
<text x="${(16 * S).toFixed(0)}" y="22" font-family="Roboto, sans-serif" font-size="15" fill="#333">РЕЗУЛЬТАТ («рамка-якорь», шаг 3): ячейки = rowOffsetsPx, верх ячейки = верх рамки; полоса/захват = union рамок; зазоры и края — «СОЗДАТЬ» (1 текст + 1 таб)</text>
${legendSvg}
<g transform="translate(${(16 * S).toFixed(0)},${LEGEND_TOP})">
<rect x="0" y="0" width="${(WIDTH_PX * S).toFixed(0)}" height="${(plan.heightPx * S).toFixed(1)}" fill="#f6f2e8"/>
<g transform="scale(${S})">${createSvg}${bandsSvg}${obvesSvg}${framesSvg}${contentSvgWrapper()}${createLabels}${obvesLabels}${marginSvg}</g>
</g>
</svg>`;

function contentSvgWrapper() {
  return units.map(contentSvg).join('');
}

writeFileSync(`${here}/result.svg`, svg);
console.log(`\nSVG → ${here}/result.svg (${svgW}x${svgH})`);
console.log(
  `расхождений: ${crossCount} из ${frames.length} рамок пересекают границы ЯЧЕЕК реальной таблицы (цель — 0 из ${frames.length}); сверка «план vs union рамок»: ${planVsUnionMismatches}`,
);
