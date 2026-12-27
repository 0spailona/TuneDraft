/**
 * Превью ревизии Т1 №2 (этап 7): зазор между рамками соседних строк.
 *
 * Берёт НАСТОЯЩИЙ buildNotebookDrawPlan (скомпилированный tsc в gen/) и
 * сравнивает:
 *   ТЕКУЩЕЕ    — фактический план (Т1 №2 внедрена): рамки = центральный блок
 *                ± padPx (12px) со всех сторон, зазор между соседями ≥
 *                minGapPx (3px) — стыков рамок нет;
 *   ПРЕДЛОЖЕНИЕ— исторические кандидаты ревизии P=6 / P=12; выбор P=12
 *                зафиксирован в theme.rowFrame (padPx/minGapPx).
 *
 * Полоса текст-строк по модели Т2а: ряд = полоса (члены бок-о-бок, общая
 * вертикаль), рамки и перенос считаются по ЧЛЕНАМ; единица документа для
 * вертикали — полоса. Контентные границы единиц считаются из примитивов
 * плана (цифры/струны/стопка текстов колонок/блок переноса) — та же
 * семантика «рамка обнимает контент», что в plan.ts.
 *
 * Запуск:  node design-preview/t1-frames/preview.mjs <genDir>
 * Выход:   design-preview/t1-frames/{current,proposed6,proposed12,block}.svg
 *          + отчёт в stdout.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const genDir = resolve(process.argv[2] ?? '.');
const MIN_GAP = 3; // кандидат theme.rowFrame.minGapPx

const { layoutNotebook } = await import(
  new URL(`file://${genDir}/domain/layout-engine/index.js`).href
);
const { buildNotebookDrawPlan, layoutTargetWidthChars } = await import(
  new URL(`file://${genDir}/infrastructure/rendering/plan.js`).href
);
const { theme } = await import(new URL(`file://${genDir}/infrastructure/rendering/theme.js`).href);

// ---------- фикстура: как на скриншоте пользователя ----------

const nb = {
  version: 1,
  id: 'tet-preview',
  name: 'Превью Т1',
  albumId: null,
  lines: [
    {
      kind: 'text-band',
      id: 'b1',
      lines: [{ kind: 'text', id: 'l1', text: 'Разминка: 1-я позиция' }],
    },
    {
      kind: 'tab',
      id: 'l2',
      tuning: [28, 33, 38, 43],
      columns: [
        {
          id: 'c1',
          kind: 'content',
          notes: [{ id: 'n1', stringIndex: 3, fret: 5, duration: 'q' }],
        },
        {
          id: 'c2',
          kind: 'content',
          notes: [{ id: 'n2', stringIndex: 3, fret: 3, duration: 'q' }],
        },
        {
          id: 'c3',
          kind: 'content',
          notes: [{ id: 'n3', stringIndex: 3, fret: 0, duration: 'q' }],
        },
        {
          id: 'c4',
          kind: 'content',
          notes: [{ id: 'n4', stringIndex: 3, fret: 5, duration: 'q' }],
        },
        {
          id: 'c5',
          kind: 'content',
          notes: [{ id: 'n5', stringIndex: 3, fret: 3, duration: 'q' }],
        },
        {
          id: 'c6',
          kind: 'content',
          notes: [{ id: 'n6', stringIndex: 3, fret: 0, duration: 'q' }],
        },
        { id: 'c7', kind: 'barline', notes: [] },
        {
          id: 'c8',
          kind: 'content',
          notes: [
            { id: 'n7', stringIndex: 0, fret: 0, duration: 'q' },
            { id: 'n8', stringIndex: 1, fret: 0, duration: 'q' },
          ],
        },
      ],
      texts: [
        { id: 't1', columnId: 'c8', text: 'Е' },
        { id: 't2', columnId: 'c8', text: 'тоника' },
      ],
    },
    { kind: 'text-band', id: 'b2', lines: [{ kind: 'text', id: 'l3', text: 'Переход на A' }] },
    {
      kind: 'tab',
      id: 'l4',
      tuning: [28, 33, 38, 43],
      columns: [
        {
          id: 'd1',
          kind: 'content',
          notes: [{ id: 'm1', stringIndex: 0, fret: 7, duration: 'q' }],
        },
        {
          id: 'd2',
          kind: 'content',
          notes: [{ id: 'm2', stringIndex: 1, fret: 7, duration: 'q' }],
        },
      ],
      texts: [{ id: 't3', columnId: 'd1', text: 'сустейн' }],
    },
    { kind: 'text-band', id: 'b3', lines: [{ kind: 'text', id: 'l5', text: 'Проверь звучание' }] },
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

const framesOf = (lineId) =>
  plan.primitives
    .filter((p) => p.kind === 'rowBandFrame' && p.lineId === lineId)
    .sort((a, b) => a.yPx - b.yPx);

// ---------- единицы документа: контентные границы из примитивов ----------

// Семантика plan.ts: верх = первая струна/верх ключа, низ = нижняя струна или
// стопка текстов колонок (+ кегль); у текст-строки — блок переноса
// (слот ± textLinePaddingPx). Системы таб-строки делят слот строки поровну.
const rowOffsets = plan.rowOffsetsPx;
const slotOf = (i) => [
  rowOffsets[i],
  i + 1 < rowOffsets.length ? rowOffsets[i + 1] : plan.heightPx,
];

const units = [];
plan.rowLineIds.forEach((lineId, rowIdx) => {
  const [slotTop, slotBottom] = slotOf(rowIdx);
  const line = nb.lines.find((l) => l.id === lineId);
  if (line.kind === 'text-band') {
    // Т2а: ряд = полоса текст-строк — члены едут бок-о-бок, вертикаль общая;
    // контент полосы = блок переноса (слот ± textLinePaddingPx), рамки и
    // строки переноса в плане несут id ЧЛЕНОВ (rowMemberIds).
    units.push({
      lineId,
      sysIdx: null,
      isText: true,
      rowIdx,
      members: plan.rowMemberIds[rowIdx] ?? [],
      label: `полоса «${line.lines
        .map((m) => m.text)
        .join(' | ')
        .slice(0, 18)}»`,
      cTop: slotTop + theme.textLinePaddingPx,
      cBottom: slotBottom - theme.textLinePaddingPx,
    });
    return;
  }
  const frames = framesOf(lineId);
  const H = (slotBottom - slotTop) / frames.length;
  frames.forEach((f, k) => {
    const sysTop = slotTop + k * H;
    const sysBottom = sysTop + H;
    const inSys = (p) => p.lineId === lineId && p.systemIndex === k;
    const strings = plan.primitives.filter((p) => p.kind === 'stringLine' && inSys(p));
    const digits = plan.primitives.filter((p) => p.kind === 'fretDigit' && inSys(p));
    // columnText не несёт systemIndex — отбираем по диапазону слота системы
    const colTexts = plan.primitives.filter(
      (p) =>
        p.kind === 'columnText' &&
        p.lineId === lineId &&
        p.yPx >= sysTop - 0.5 &&
        p.yPx <= sysBottom + 0.5,
    );
    // Контентные границы = КРАЕВЫЕ ЭЛЕМЕНТЫ КОЛОНКИ (уточнение пользователя):
    // верх — верх глифа цифры на верхней струне, низ — низ глифа цифры на
    // нижней струне или низ стопки текстов колонок. DIGIT_HALF ≈ полвысоты
    // глифа цифры (моно 16px); струна проходит через центр глифа.
    const DIGIT_HALF = 6;
    const cTop = digits.length
      ? Math.min(...digits.map((d) => d.yPx - DIGIT_HALF))
      : Math.min(...strings.map((s) => s.yPx));
    const cBottom = Math.max(
      ...digits.map((d) => d.yPx + DIGIT_HALF),
      ...strings.map((s) => s.yPx),
      ...colTexts.map((t) => t.yPx + 12),
    );
    units.push({
      lineId,
      sysIdx: k,
      isText: false,
      rowIdx,
      label: `система #${k}`,
      cTop,
      cBottom,
      sysTop,
      sysBottom,
    });
  });
});

// ---------- рамки: текущая формула vs предложение ----------

// ТЕКУЩЕЕ: фактические рамки плана (центральный блок ± padPx, зазоры ≥
// minGapPx — ревизия Т1 №2 внедрена).
const actualFrames = plan.primitives
  .filter((p) => p.kind === 'rowBandFrame')
  .sort((a, b) => a.yPx - b.yPx);
const actualGaps = actualFrames
  .slice(1)
  .map((f, j) => +(f.yPx - (actualFrames[j].yPx + actualFrames[j].heightPx)).toFixed(2));
// ПРЕДЛОЖЕНИЕ (термин «центральный блок»): рамки всех строк = полоса таб-строки
// ± P, P одинаков со всех сторон. Вертикаль: интерьерные зоны —
// min(P, max((зона − 3)/2, 0)) → зазор между соседями ≥ 3px; краевые зоны —
// min(P, зона/2), как сейчас. Историческая альтернатива ревизии Т1 №2
// (внедрён её вариант P=12); при Т2а полоса текст-строк уже на оси — перенос
// центрируется в сегменте члена, сдвиг не нужен.
const tabContent = plan.primitives.filter((p) => p.kind !== 'textRow' && p.kind !== 'rowBandFrame');
const bandLeft = Math.min(...tabContent.filter((p) => p.xPx !== undefined).map((p) => p.xPx));
const bandRight = Math.max(
  ...tabContent
    .filter((p) => p.xPx !== undefined && p.widthPx !== undefined)
    .map((p) => p.xPx + p.widthPx),
);
const INNER_LEFT = theme.documentSidePaddingPx + theme.rowFrame.padPx;
const TEXT_SHIFT = 0;

const gapsOf = (rects) => rects.slice(1).map((r, j) => +(r.top - rects[j].bottom).toFixed(2));

const variants = [6, 12].map((P) => {
  // Рост межстрочных зон: чтобы паддинг P держался СО ВСЕХ СТОРОН при зазоре
  // ≥3px, зона между соседними строками должна быть ≥ 2P+3; нижнее краевое
  // поле документа — ≥ 2P (краевой паддинг = зона/2). Верхнее поле (32px)
  // уже даёт полный P. Строки разъезжаются вниз накопленно, документ растёт.
  const shifts = [];
  let acc = 0;
  let prevRow = null;
  let prevBottom = null;
  units.forEach((u) => {
    if (prevRow !== null && u.rowIdx !== prevRow) {
      const need = 2 * P + MIN_GAP - (u.cTop - prevBottom);
      if (need > 0) acc += need;
    }
    shifts.push(acc);
    prevRow = u.rowIdx;
    prevBottom = u.cBottom;
  });
  const lastShift = shifts.at(-1) ?? 0;
  const bottomZone0 = plan.heightPx - units.at(-1).cBottom;
  const bottomZone1 = Math.max(bottomZone0, 2 * P);
  const docH = plan.heightPx + lastShift + (bottomZone1 - bottomZone0);
  const bounds = units.map((u, j) => ({
    cTop: u.cTop + shifts[j],
    cBottom: u.cBottom + shifts[j],
  }));
  const pads = bounds.map((b, j) => {
    const zoneAbove = j === 0 ? b.cTop : b.cTop - bounds[j - 1].cBottom;
    const zoneBelow = j === bounds.length - 1 ? docH - b.cBottom : bounds[j + 1].cTop - b.cBottom;
    const padTop =
      j === 0 ? Math.min(P, zoneAbove / 2) : Math.min(P, Math.max((zoneAbove - MIN_GAP) / 2, 0));
    const padBottom =
      j === bounds.length - 1
        ? Math.min(P, zoneBelow / 2)
        : Math.min(P, Math.max((zoneBelow - MIN_GAP) / 2, 0));
    return { padTop, padBottom };
  });
  const rects = bounds.map((b, j) => ({
    left: bandLeft - P,
    right: bandRight + P,
    top: b.cTop - pads[j].padTop,
    bottom: b.cBottom + pads[j].padBottom,
  }));
  const gaps = gapsOf(rects);
  const badGaps = gaps.filter((g) => g < MIN_GAP - 0.01);
  const shortPad = pads.filter((p) => Math.min(p.padTop, p.padBottom) < P - 0.01);
  const outOfDoc = rects.filter(
    (r) => r.top < -0.01 || r.bottom > docH + 0.01 || r.left < 0 || r.right > WIDTH_PX,
  );
  return {
    P,
    shifts,
    docH,
    rects,
    gaps,
    ok: badGaps.length === 0 && shortPad.length === 0 && outOfDoc.length === 0,
    note:
      (badGaps.length
        ? `зазоры < ${MIN_GAP}px`
        : `зазоры ≥ ${MIN_GAP}px ✓; паддинг ровно ${P}px со всех сторон ✓`) +
      (shortPad.length ? `; паддинг меньше ${P}px у ${shortPad.length} рамок` : '') +
      (outOfDoc.length ? `; выход за документ` : ''),
  };
});

// ---------- отчёт ----------

console.log(
  `документ: heightPx=${plan.heightPx.toFixed(1)}  widthChars=${widthChars}  MIN_GAP=${MIN_GAP}`,
);
console.log('\n=== ТЕКУЩЕЕ (фактический план, рамки = центральный блок ± padPx) ===');
actualFrames.forEach((f, j) =>
  console.log(
    `рамка #${j} y [${f.yPx.toFixed(1)} .. ${(f.yPx + f.heightPx).toFixed(1)}]` +
      ` x [${f.xPx.toFixed(1)} .. ${(f.xPx + f.widthPx).toFixed(1)}]`,
  ),
);
console.log('стыки между соседями:', actualGaps.map((g) => `${g.toFixed(1)}px`).join('  '));
console.log('\nконтентные границы единиц (краевые элементы колонок):');
units.forEach((u) =>
  console.log(`  ${u.label.padEnd(24)} y [${u.cTop.toFixed(1)} .. ${u.cBottom.toFixed(1)}]`),
);
const curStuck = actualGaps.filter((g) => g < 1).length;
console.log(
  `полоса таб-строки: [${bandLeft.toFixed(1)} .. ${bandRight.toFixed(1)}]  ось набора (боковой паддинг ${theme.rowFrame.padPx}px): ${INNER_LEFT.toFixed(1)} — перенос полосы центрируется в сегментах членов (Т2а)`,
);
for (const v of variants) {
  console.log(`\n=== ПРЕДЛОЖЕНИЕ P=${v.P} (рамки = полоса ± ${v.P}px со всех сторон) ===`);
  console.log(
    `высота документа: ${plan.heightPx.toFixed(1)} → ${v.docH.toFixed(1)}px (+${(v.docH - plan.heightPx).toFixed(1)})`,
  );
  units.forEach((u, j) =>
    console.log(
      `${u.label.padEnd(24)} рамка x [${v.rects[j].left.toFixed(1)} .. ${v.rects[j].right.toFixed(1)}]` +
        ` y [${v.rects[j].top.toFixed(1)} .. ${v.rects[j].bottom.toFixed(1)}]` +
        ` (сдвиг строки +${v.shifts[j].toFixed(1)}px)`,
    ),
  );
  console.log(
    'стыки по вертикали:',
    v.gaps.map((g) => `${g.toFixed(1)}px`).join('  '),
    '→',
    v.note,
  );
}
console.log(
  `\nсейчас: стыков ${curStuck} из ${actualGaps.length}, рамки x [${theme.documentSidePaddingPx} .. ${WIDTH_PX - theme.documentSidePaddingPx}] (поля документа)`,
);

// ---------- SVG ----------

const INK = '#2b2620';
const MUTED = '#8a8577';
const RED = '#c0392b';
const GREEN = '#1e7d3e';
const S = 1.4;
const H = plan.heightPx;

const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function contentSvg(u, textShift = 0, dy = 0) {
  let out = '';
  if (u.isText) {
    // Т2а: строки переноса в плане несут id ЧЛЕНА полосы — отбираем по
    // членам ряда (у ряда из одного члена список из одного id).
    const memberIds = u.members ?? [u.lineId];
    for (const p of plan.primitives) {
      if (p.kind === 'textRow' && memberIds.includes(p.lineId)) {
        out += `<text x="${(p.xPx + textShift).toFixed(1)}" y="${(p.yPx + dy + 14).toFixed(1)}" font-family="Roboto, sans-serif" font-size="18" fill="${INK}">${esc(p.text)}</text>`;
      }
    }
    return out;
  }
  for (const p of plan.primitives) {
    if (p.lineId !== u.lineId) continue;
    // columnText не несёт systemIndex — отбираем по диапазону слота системы.
    if (p.kind === 'columnText') {
      if (u.sysTop === undefined || p.yPx < u.sysTop - 0.5 || p.yPx > u.sysBottom + 0.5) continue;
    } else if (p.systemIndex !== u.sysIdx) continue;
    if (p.kind === 'stringLine') {
      out += `<line x1="${p.xPx.toFixed(1)}" y1="${(p.yPx + dy).toFixed(1)}" x2="${(p.xPx + p.widthPx).toFixed(1)}" y2="${(p.yPx + dy).toFixed(1)}" stroke="${INK}" stroke-width="1"/>`;
    }
    if (p.kind === 'tuningLabel') {
      // Метка строя (№2): правый якорь плана — как в приложении (skia меряет
      // и рисует правым краем к началу струн минус зазор); muted, моно 12.
      out += `<text x="${p.xPx.toFixed(1)}" y="${(p.yPx + dy).toFixed(1)}" dominant-baseline="central" text-anchor="end" font-family="monospace" font-size="12" fill="${MUTED}">${esc(p.text)}</text>`;
    }
    if (p.kind === 'fretDigit') {
      out += `<text x="${p.xPx.toFixed(1)}" y="${(p.yPx + dy).toFixed(1)}" dominant-baseline="central" font-family="monospace" font-size="16" fill="${INK}">${p.fret}</text>`;
    }
    if (p.kind === 'barline') {
      out += `<line x1="${p.xPx.toFixed(1)}" y1="${(p.yTopPx + dy).toFixed(1)}" x2="${p.xPx.toFixed(1)}" y2="${(p.yBottomPx + dy).toFixed(1)}" stroke="${INK}" stroke-width="1.4"/>`;
    }
    if (p.kind === 'columnText') {
      out += `<text x="${p.xPx.toFixed(1)}" y="${(p.yPx + dy + 10).toFixed(1)}" font-family="monospace" font-size="12" fill="${INK}">${esc(p.text)}</text>`;
    }
  }
  return out;
}

// вертикальная скобка-размер справа: между y1..y2 с подписью значения
const DIM_X = WIDTH_PX - 26;
function gapMark(y1, y2, value, color) {
  return (
    `<line x1="${DIM_X - 5}" y1="${y1.toFixed(1)}" x2="${DIM_X + 5}" y2="${y1.toFixed(1)}" stroke="${color}" stroke-width="1"/>` +
    `<line x1="${DIM_X - 5}" y1="${y2.toFixed(1)}" x2="${DIM_X + 5}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="1"/>` +
    `<line x1="${DIM_X}" y1="${y1.toFixed(1)}" x2="${DIM_X}" y2="${y2.toFixed(1)}" stroke="${color}" stroke-width="1"/>` +
    `<text x="${DIM_X + 8}" y="${((y1 + y2) / 2).toFixed(1)}" dominant-baseline="central" font-size="11" fill="${color}">${value}</text>`
  );
}

function svgDoc(framesSvg, gapsSvg, contentSvgStr, title, docH = H) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH_PX * S} ${(docH * S + 56).toFixed(0)}" width="${WIDTH_PX * S}" height="${(docH * S + 56).toFixed(0)}">
<rect width="100%" height="100%" fill="#faf8f3"/>
<g transform="translate(${(16 * S).toFixed(0)},${(36 * S).toFixed(0)})">
<rect x="0" y="0" width="${WIDTH_PX * S}" height="${(docH * S).toFixed(1)}" fill="#f6f2e8"/>
<g transform="scale(${S})">${framesSvg}${contentSvgStr}${gapsSvg}</g>
</g>
<text x="${(16 * S).toFixed(0)}" y="22" font-family="Roboto, sans-serif" font-size="15" fill="#333">${esc(title)}</text>
</svg>`;
}

// CURRENT
let curFrames = '';
actualFrames.forEach((f) => {
  curFrames += `<rect x="${f.xPx.toFixed(1)}" y="${f.yPx.toFixed(1)}" width="${f.widthPx.toFixed(1)}" height="${f.heightPx.toFixed(1)}" fill="none" rx="${theme.rowFrame.radiusPx}" stroke="${MUTED}" stroke-width="1" stroke-dasharray="4 4"/>`;
});
let curContent = '';
units.forEach((u) => {
  curContent += contentSvg(u);
});
let curGapsSvg = '';
actualGaps.forEach((g, j) => {
  const y1 = actualFrames[j].yPx + actualFrames[j].heightPx;
  const y2 = actualFrames[j + 1].yPx;
  curGapsSvg += gapMark(y1, y2, `стык ${g.toFixed(1)}px`, g < 1 ? RED : MUTED);
});
// подсказка у первого стыка
{
  const j0 = actualGaps.findIndex((g) => g < 1);
  if (j0 >= 0) {
    curGapsSvg += `<text x="${WIDTH_PX / 2 - 190}" y="${((actualFrames[j0].yPx + actualFrames[j0].heightPx + actualFrames[j0 + 1].yPx) / 2 + 4).toFixed(1)}" font-size="12" fill="${RED}">← рамки соседних строк слипаются</text>`;
  }
}

// PROPOSED: варианты центрального блока (термин пользователя) P=6 / P=12
const outDir = resolve(import.meta.dirname);
for (const v of variants) {
  const frames = v.rects
    .map(
      (r) =>
        `<rect x="${r.left.toFixed(1)}" y="${r.top.toFixed(1)}" width="${(r.right - r.left).toFixed(1)}" height="${(r.bottom - r.top).toFixed(1)}" fill="none" rx="${theme.rowFrame.radiusPx}" stroke="${MUTED}" stroke-width="1" stroke-dasharray="4 4"/>`,
    )
    .join('');
  const content = units.map((u, j) => contentSvg(u, TEXT_SHIFT, v.shifts[j])).join('');
  let gapsSvg = v.gaps
    .map((g, j) => gapMark(v.rects[j].bottom, v.rects[j + 1].top, `${g.toFixed(1)}px`, GREEN))
    .join('');
  gapsSvg += `<text x="${WIDTH_PX / 2 - 210}" y="${((v.rects[0].bottom + v.rects[1].top) / 2 + 4).toFixed(1)}" font-size="12" fill="${GREEN}">← рамки всех строк = полоса таб-строки ± ${v.P}px, паддинг ${v.P}px со всех сторон</text>`;
  writeFileSync(
    `${outDir}/proposed${v.P}.svg`,
    svgDoc(
      frames,
      gapsSvg,
      content,
      `ПРЕДЛОЖЕНИЕ P=${v.P}: центральный блок = ширина таб-строки ± ${v.P}px; документ ${plan.heightPx.toFixed(0)} → ${v.docH.toFixed(0)}px${v.ok ? '' : ' — ' + v.note}`,
      v.docH,
    ),
  );
}

// BLOCK: границы центрального блока (поля документа 16px) поверх текущего плана —
// визуальная фиксация стандарта: рамки стоят НА границах, весь контент внутри.
const SIDE = theme.documentSidePaddingPx;
const BLUE = '#2b6cb0';
let blockOverlay =
  `<line x1="${SIDE}" y1="6" x2="${SIDE}" y2="${H - 6}" stroke="${BLUE}" stroke-width="1.6"/>` +
  `<line x1="${WIDTH_PX - SIDE}" y1="6" x2="${WIDTH_PX - SIDE}" y2="${H - 6}" stroke="${BLUE}" stroke-width="1.6"/>` +
  `<text x="${SIDE + 6}" y="20" font-size="12" fill="${BLUE}">границы центрального блока страницы = боковые поля ${SIDE}px</text>`;
// контроль: рамки должны стоять ровно на границах, контент — внутри
let outOfBlock = 0;
{
  const content = plan.primitives.filter((p) => p.kind !== 'rowBandFrame');
  const left = Math.min(...content.filter((p) => p.xPx !== undefined).map((p) => p.xPx));
  const right = Math.max(
    ...content
      .filter((p) => p.xPx !== undefined && p.widthPx !== undefined)
      .map((p) => p.xPx + p.widthPx),
  );
  if (left < SIDE - 0.01 || right > WIDTH_PX - SIDE + 0.01) outOfBlock += 1;
  console.log(
    `\nЦЕНТРАЛЬНЫЙ БЛОК [${SIDE} .. ${WIDTH_PX - SIDE}]: крайний контент [${left.toFixed(1)} .. ${right.toFixed(1)}] → ` +
      (outOfBlock === 0 ? 'весь контент внутри ✓' : '✗ ЕСТЬ ВЫХОД ЗА БЛОК'),
  );
}
blockOverlay += `<text x="${SIDE + 6}" y="38" font-size="12" fill="${outOfBlock === 0 ? GREEN : RED}">${outOfBlock === 0 ? 'весь контент строк — внутри блока ✓ (инвариант)' : '✗ контент выходит за блок'}</text>`;

writeFileSync(
  `${outDir}/current.svg`,
  svgDoc(
    curFrames,
    curGapsSvg,
    curContent,
    `СЕЙЧАС (Т1 №2): рамки = центральный блок ± ${theme.rowFrame.padPx}px` +
      (actualGaps.some((g) => g < 1)
        ? ' — стыки между соседними рамками 0px (подчёркнуто)'
        : ` — зазоры между соседями ≥ ${MIN_GAP}px, стыков нет`),
  ),
);
writeFileSync(
  `${outDir}/block.svg`,
  svgDoc(
    curFrames,
    blockOverlay,
    curContent,
    `ПРЕЖНЯЯ ИНТЕРПРЕТАЦИЯ (поля документа ${SIDE}px) — заменена термином «центральный блок»`,
  ),
);

console.log(`SVG → ${outDir}/{current,proposed6,proposed12,block}.svg`);
