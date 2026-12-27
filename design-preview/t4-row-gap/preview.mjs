/**
 * Превью З1/Т4 (сводный план шага 6): видимый межстрочный зазор между
 * пунктирными рамками соседних строк.
 *
 * Берёт НАСТОЯЩИЙ buildNotebookDrawPlan (скомпилированный tsc в gen/) и
 * сравнивает:
 *   БЫЛО  — theme.rowFrame.minGapPx = 3 (текущая тема): видимый зазор между
 *           рамками соседних строк = minGapPx (межстрочная зона
 *           2·padPx + minGapPx = 27px);
 *   БУДЕТ — theme.rowFrame.minGapPx = 20 (решение автора 2026-12-13,
 *           сводный план §2): видимый зазор = 20px (зона 44px).
 *
 * Формулы plan.ts не меняются (читают константу): targetZonePx =
 * 2·rowFramePadPx + rowFrameMinGapPx, интерьерные паддинги рамки =
 * min(padPx, (зона − minGapPx)/2). Превью фиксирует «как есть» и «как
 * будет» на одном и том же документе (№14 — план = функция темы).
 *
 * Запуск:  node design-preview/t4-row-gap/preview.mjs <genDir> [--dump]
 * Выход:   design-preview/t4-row-gap/{was,will,compare}.svg
 *          + отчёт в stdout.
 */
import { writeFileSync } from 'node:fs';
import { resolve } from 'node:path';

const genDir = resolve(process.argv[2] ?? '.');
const DUMP = process.argv.includes('--dump');
// З1/Т4 (сводный план §2): зазор 20px — см. решения ниже (WAS_GAP 3 → БУДЕТ тема).

const layoutMod = await import(new URL(`file://${genDir}/domain/layout-engine/index.js`).href);
const layoutEngine = layoutMod.default ?? layoutMod;
const { layoutNotebook } = layoutEngine;
const planMod = await import(new URL(`file://${genDir}/infrastructure/rendering/plan.js`).href);
const { buildNotebookDrawPlan, layoutTargetWidthChars } = planMod.default ?? planMod;
const themeMod = await import(new URL(`file://${genDir}/infrastructure/rendering/theme.js`).href);
const { theme: BASE_THEME } = themeMod.default ?? themeMod;

// ---------- фикстура: все четыре типа стыков (текст→таб, таб→таб, таб→текст, текст→текст) ----------

const tabRow = (id, frets) => ({
  kind: 'tab',
  id,
  tuning: [28, 33, 38, 43],
  columns: frets.map((fret, i) => ({
    id: `${id}-c${i + 1}`,
    kind: 'content',
    notes: [{ id: `${id}-n${i + 1}`, stringIndex: 3, fret, duration: 'q' }],
  })),
  texts: [],
});

const textBand = (id, text) => ({
  kind: 'text-band',
  id,
  lines: [{ kind: 'text', id: `${id}-l1`, text }],
});

const nb = {
  version: 1,
  id: 'tet-preview-gap',
  name: 'Превью зазора',
  albumId: null,
  lines: [
    textBand('b1', 'Разминка: 1-я позиция'),
    tabRow('t1', [5, 3, 0, 5, 3, 0]),
    tabRow('t2', [7, 5, 3, 7, 5, 3]),
    textBand('b2', 'Переход на A: держим ритм'),
    textBand('b3', 'Проверь звучание'),
    textBand('b4', 'Сустейн на последней ноте'),
  ],
};

// ---------- входные числа, как в приложении ----------

const WIDTH_PX = 800;
const ADVANCE_PX = 9.6;
const measurer = { measureTextWidthPx: (t) => t.length * 9.4 };

const widthChars = layoutTargetWidthChars(WIDTH_PX, ADVANCE_PX, BASE_THEME);
const layout = layoutNotebook(nb, { widthChars });

// БЫЛО — исторический снимок темы до З1/Т4 (minGapPx 3); БУДЕТ — текущая
// тема (minGapPx 20, решение автора 2026-12-13, сводный план §2).
const WAS_GAP = 3;
const wasTheme = JSON.parse(JSON.stringify(BASE_THEME));
wasTheme.rowFrame.minGapPx = WAS_GAP;

const build = (theme) =>
  buildNotebookDrawPlan(nb, layout, {
    theme,
    advancePx: ADVANCE_PX,
    widthPx: WIDTH_PX,
    measurer,
  });

const planA = build(wasTheme); // БЫЛО — снимок темы до З1/Т4 (minGap 3)
const planB = build(BASE_THEME); // БУДЕТ — текущая тема (minGap 20)

const memberIdsOf = (lineId) => {
  const line = nb.lines.find((l) => l.id === lineId);
  return line && line.kind === 'text-band' ? line.lines.map((m) => m.id) : [lineId];
};

const framesOf = (plan) =>
  plan.rowLineIds.map((lineId) => {
    const ids = memberIdsOf(lineId);
    const frame = plan.primitives.find((p) => p.kind === 'rowBandFrame' && ids.includes(p.lineId));
    return { lineId, frame };
  });

const seamsOf = (plan) => {
  const rows = framesOf(plan);
  const seams = [];
  for (let i = 0; i < rows.length - 1; i += 1) {
    const upper = rows[i].frame;
    const lower = rows[i + 1].frame;
    seams.push({
      upperLineId: rows[i].lineId,
      lowerLineId: rows[i + 1].lineId,
      gapPx: +(lower.yPx - (upper.yPx + upper.heightPx)).toFixed(1),
    });
  }
  return seams;
};

if (DUMP) {
  const kinds = new Map();
  for (const p of planA.primitives) if (!kinds.has(p.kind)) kinds.set(p.kind, p);
  console.log('heightA', planA.heightPx, 'heightB', planB.heightPx);
  console.log('rowLineIds', planA.rowLineIds);
  console.log('seamsA', seamsOf(planA));
  console.log('seamsB', seamsOf(planB));
  for (const [kind, p] of kinds) console.log(kind, JSON.stringify(p));
  process.exit(0);
}

// ---------- отрисовка ----------

const S = 1.4; // масштаб SVG→пиксели превью
const C = {
  paper: BASE_THEME.colors.background,
  ink: BASE_THEME.colors.ink,
  muted: BASE_THEME.colors.muted,
  accent: BASE_THEME.colors.accent ?? '#B23A2E',
  was: '#B23A2E',
  will: '#1F7A3D',
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;');

/** Панель: честный рендер примитивов плана + размерные выноски стыков. */
function panel(plan, title, accent, annotateSeamIndex) {
  const H = plan.heightPx;
  const rows = framesOf(plan);
  const seams = seamsOf(plan);

  const parts = [];
  for (const p of plan.primitives) {
    switch (p.kind) {
      case 'stringLine':
        parts.push(
          `<line x1="${p.xPx}" y1="${p.yPx}" x2="${p.xPx + (p.widthPx ?? 0)}" y2="${p.yPx}" stroke="${C.ink}" stroke-width="1"/>`,
        );
        break;
      case 'barline':
        parts.push(
          `<line x1="${p.xPx}" y1="${p.yTopPx}" x2="${p.xPx}" y2="${p.yBottomPx}" stroke="${C.accent}" stroke-width="1.2"/>`,
        );
        break;
      case 'fretDigit':
        parts.push(
          `<text x="${p.xPx + 4.8}" y="${p.yPx}" font-family="monospace" font-size="11" fill="${C.ink}" text-anchor="middle" dominant-baseline="central">${esc(p.fret)}</text>`,
        );
        break;
      case 'tuningLabel':
      case 'columnText':
      case 'textRow': {
        const fs = p.kind === 'textRow' ? 13 : 11;
        const fill = p.kind === 'textRow' ? C.ink : p.kind === 'columnText' ? '#555555' : C.ink;
        parts.push(
          `<text x="${p.xPx}" y="${p.yPx + (p.heightPx ?? fs)}" font-family="monospace" font-size="${fs}" fill="${fill}" text-anchor="start">${esc(p.text)}</text>`,
        );
        break;
      }
      case 'rowBandFrame':
        parts.push(
          `<rect x="${p.xPx}" y="${p.yPx}" width="${p.widthPx}" height="${p.heightPx}" fill="none" stroke="${C.muted}" stroke-width="1" stroke-dasharray="4 4"/>`,
        );
        break;
      default:
        break; // зоны/селекции в превью не рисуем
    }
  }

  // Размерные выноски на выбранном стыке: зазор (между пунктирами) и зона
  // (между контентами = высота ячейки минус контент — здесь показываем
  // зазор и межстрочную зону рамок вместе).
  if (annotateSeamIndex !== undefined && seams[annotateSeamIndex]) {
    const seam = seams[annotateSeamIndex];
    const upper = rows[annotateSeamIndex].frame;
    const lower = rows[annotateSeamIndex + 1].frame;
    const frameLeft = Math.min(...rows.map((r) => r.frame.xPx));
    const x = Math.max(30, frameLeft - 30); // стрелка в левом поле, вне рамок
    const boxX = Math.max(4, x - 64);
    const yGapMid = (upper.yPx + upper.heightPx + lower.yPx) / 2;
    // стрелка зазора
    parts.push(
      `<line x1="${x}" y1="${upper.yPx + upper.heightPx}" x2="${x}" y2="${lower.yPx}" stroke="${accent}" stroke-width="1.6"/>`,
      `<line x1="${x - 5}" y1="${upper.yPx + upper.heightPx}" x2="${x + 5}" y2="${upper.yPx + upper.heightPx}" stroke="${accent}" stroke-width="1.6"/>`,
      `<line x1="${x - 5}" y1="${lower.yPx}" x2="${x + 5}" y2="${lower.yPx}" stroke="${accent}" stroke-width="1.6"/>`,
      `<rect x="${boxX}" y="${yGapMid - 9}" width="${58}" height="18" fill="${C.paper}" stroke="${accent}" stroke-width="0.8"/>`,
      `<text x="${boxX + 4}" y="${yGapMid + 4}" font-family="monospace" font-size="12" fill="${accent}">зазор ${seam.gapPx}px</text>`,
    );
    // подпись зоны (2·padPx + minGapPx)
    parts.push(
      `<text x="${boxX}" y="${yGapMid + 26}" font-family="monospace" font-size="11" fill="${accent}">зона 2·12+${accent === C.will ? 20 : 3}=${2 * 12 + (accent === C.will ? 20 : 3)}px</text>`,
    );
  }

  const header = 34;
  const legend = seams
    .map(
      (s, i) =>
        `<text x="${14}" y="${header + H + 18 + i * 14}" font-family="monospace" font-size="11" fill="${i === annotateSeamIndex ? accent : '#666666'}">${esc(`${s.upperLineId} → ${s.lowerLineId}: зазор ${s.gapPx}px${i === annotateSeamIndex ? '  ← выноска' : ''}`)}</text>`,
    )
    .join('');
  const panelH = header + H + 22 + seams.length * 14 + 8;
  const svg = `<g transform="translate(0,0)">
    <rect x="0" y="0" width="${WIDTH_PX * S}" height="${panelH * S}" fill="${C.paper}"/>
    <g transform="scale(${S})">
      <text x="14" y="21" font-family="monospace" font-size="14" font-weight="bold" fill="${accent}">${esc(title)}</text>
      <text x="${WIDTH_PX - 190}" y="21" font-family="monospace" font-size="12" fill="#666666">высота документа ${H}px</text>
      <g transform="translate(0,${header})">${parts.join('\n')}</g>
      ${legend}
    </g>
  </g>`;
  return { svg, panelH };
}

const seamIdx = 2; // стык таб→текст (t2 → b2) — выноска размеров
const a = panel(
  planA,
  `БЫЛО — minGapPx 3: зазор ${seamsOf(planA)[seamIdx].gapPx}px`,
  C.was,
  seamIdx,
);
const b = panel(
  planB,
  `БУДЕТ — minGapPx 20: зазор ${seamsOf(planB)[seamIdx].gapPx}px`,
  C.will,
  seamIdx,
);

const wrap = (inner, h) =>
  `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH_PX * S} ${(h * S).toFixed(0)}" width="${WIDTH_PX * S}" height="${(h * S).toFixed(0)}">${inner}</svg>`;

const outDir = resolve(import.meta.dirname);
writeFileSync(`${outDir}/was.svg`, wrap(a.svg, a.panelH));
writeFileSync(`${outDir}/will.svg`, wrap(b.svg, b.panelH));
const sep = `<rect x="0" y="${(a.panelH * S).toFixed(0)}" width="${WIDTH_PX * S}" height="4" fill="#333333"/>`;
const combined = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${WIDTH_PX * S} ${((a.panelH + b.panelH) * S + 4).toFixed(0)}" width="${WIDTH_PX * S}" height="${((a.panelH + b.panelH) * S + 4).toFixed(0)}"><g transform="translate(0,0)">${a.svg}</g><g transform="translate(0,${(a.panelH * S + 4).toFixed(0)})">${b.svg}</g>${sep}</svg>`;
writeFileSync(`${outDir}/compare.svg`, combined);

console.log(
  `БЫЛО : высота ${planA.heightPx}px, стыки ${JSON.stringify(seamsOf(planA).map((s) => s.gapPx))}`,
);
console.log(
  `БУДЕТ: высота ${planB.heightPx}px, стыки ${JSON.stringify(seamsOf(planB).map((s) => s.gapPx))}`,
);
console.log(`SVG → ${outDir}/{was,will,compare}.svg`);
