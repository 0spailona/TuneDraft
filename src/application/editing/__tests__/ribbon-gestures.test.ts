// Тесты чистых решений жестов ленты (№36, этап 6): drop drag'а — позиция
// move-line в пост-удалении нумерации, no-op «на месте», промах мимо ленты
// (возврат без мутации); позиция вставки лонг-тапа пустого места (решение 2:
// между соседними строками); скорость автоскролла у краёв вьюпорта;
// «Удалить выбранное» (2-й тур ревью, находка 1а: вся строка — delete-line,
// иначе delete-selected-columns). Корзина drag'а упразднена Т2 (этап 7) —
// её блок удалён вместе с резолвером попадания; механизм замены — отдельное
// ТЗ.
// Геометрия — синтетическая таблица границ строк (№28):
// решения не знают ни плана, ни платформы. Контракт конвейера для этих
// интентов (ровно одна мутация, undo ≤ 3) покрыт controller.test.ts (этап 6,
// «перенос и удаление строк» и «новые интенты строк»).

import {
  RIBBON_AUTOSCROLL_EDGE_ZONE_PX,
  RIBBON_AUTOSCROLL_MAX_SPEED_PX_PER_TICK,
  RIBBON_AUTOSCROLL_TICK_MS,
  resolveDeletionIntent,
  resolveMoveContainerTarget,
  resolveRibbonDrop,
  resolveRibbonInsertPosition,
  ribbonAutoscrollSpeedPxPerTick,
} from '../ribbon-gestures';
import type { RibbonGeometry } from '../ribbon-gestures';
import type { ColumnRangeSelection } from '../types';
import type { EntityId, TabLine } from '../../../domain/tabulature/types';

/** Лента из четырёх строк по 100 px: границы [32, 132, 232, 332, 432]. */
const GEOMETRY: RibbonGeometry = {
  rowOffsetsPx: [32, 132, 232, 332, 432],
  rowLineIds: ['l0', 'l1', 'l2', 'l3'],
};

// ─── resolveRibbonDrop: drop drag-переноса (№36) ────────────────────────────

describe('resolveRibbonDrop: промах мимо ленты — null, без мутации (№36)', () => {
  it('точка выше первой строки (верхнее поле документа) — null', () => {
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 31)).toBeNull();
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 0)).toBeNull();
    expect(resolveRibbonDrop(GEOMETRY, 'l1', -100)).toBeNull();
  });

  it('точка ниже последней строки (хвост бумаги) — null', () => {
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 432)).toBeNull();
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 9999)).toBeNull();
  });

  it('NaN и пустая лента и чужой id — null (тотальность, безопасный fallback)', () => {
    expect(resolveRibbonDrop(GEOMETRY, 'l1', Number.NaN)).toBeNull();
    expect(resolveRibbonDrop({ rowOffsetsPx: [32, 32], rowLineIds: [] }, 'l0', 100)).toBeNull();
    expect(resolveRibbonDrop(GEOMETRY, 'nope', 150)).toBeNull();
  });
});

describe('resolveRibbonDrop: перенос l1 (индекс 1) по полосам строк', () => {
  it('верхняя половина строки 0 — перед ней: toPosition 0, граница = верх ленты', () => {
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 50)).toEqual({
      toPosition: 0,
      isNoOp: false,
      boundaryYPx: 32,
    });
  });

  it('нижняя половина строки 0, вся своя полоса и верх соседа снизу — «на месте» (no-op)', () => {
    // Границы вокруг текущего индекса: y=100 → «после строки 0», y=150/200 →
    // «до/после самой l1», y=250 → «перед строкой 2» — все четыре зазора
    // эквивалентны текущему положению: интент не диспетчеризуется вовсе.
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 100)).toEqual({
      toPosition: 1,
      isNoOp: true,
      boundaryYPx: 132,
    });
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 150)?.isNoOp).toBe(true);
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 200)?.isNoOp).toBe(true);
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 250)?.isNoOp).toBe(true);
  });

  it('нижняя половина строки 2 и верх строки 3 — на одну вниз: toPosition 2', () => {
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 300)).toEqual({
      toPosition: 2,
      isNoOp: false,
      boundaryYPx: 332,
    });
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 350)).toEqual({
      toPosition: 2,
      isNoOp: false,
      boundaryYPx: 332,
    });
  });

  it('нижняя половина последней строки — в самый низ: toPosition 3', () => {
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 400)).toEqual({
      toPosition: 3,
      isNoOp: false,
      boundaryYPx: 432,
    });
    expect(resolveRibbonDrop(GEOMETRY, 'l1', 431)?.toPosition).toBe(3);
  });
});

describe('resolveRibbonDrop: перенос l3 (последняя строка)', () => {
  it('вверх в верхнюю половину строки 0 — в самый верх (позиции после удаления)', () => {
    expect(resolveRibbonDrop(GEOMETRY, 'l3', 50)).toEqual({
      toPosition: 0,
      isNoOp: false,
      boundaryYPx: 32,
    });
    // Верхняя половина строки 2 — тоже «перед l2»: на одну вверх (k = 2).
    expect(resolveRibbonDrop(GEOMETRY, 'l3', 250)).toEqual({
      toPosition: 2,
      isNoOp: false,
      boundaryYPx: 232,
    });
  });

  it('зазоры вокруг текущего индекса — no-op', () => {
    expect(resolveRibbonDrop(GEOMETRY, 'l3', 300)?.isNoOp).toBe(true);
    expect(resolveRibbonDrop(GEOMETRY, 'l3', 400)?.isNoOp).toBe(true);
  });
});

// ─── resolveRibbonInsertPosition: лонг-тап пустого места (№36, решение 2) ───

describe('resolveRibbonInsertPosition: место нажатия между соседними строками', () => {
  it('верхняя половина строки — перед ней, нижняя — после (середина делит)', () => {
    expect(resolveRibbonInsertPosition(GEOMETRY, 50)).toBe(0);
    expect(resolveRibbonInsertPosition(GEOMETRY, 100)).toBe(1);
    expect(resolveRibbonInsertPosition(GEOMETRY, 150)).toBe(1);
    expect(resolveRibbonInsertPosition(GEOMETRY, 200)).toBe(2);
    expect(resolveRibbonInsertPosition(GEOMETRY, 250)).toBe(2);
  });

  it('края документа: верхнее поле — 0, нижняя половина последней строки и хвост — конец ленты', () => {
    expect(resolveRibbonInsertPosition(GEOMETRY, 31)).toBe(0);
    expect(resolveRibbonInsertPosition(GEOMETRY, 400)).toBe(4);
    expect(resolveRibbonInsertPosition(GEOMETRY, 432)).toBe(4);
    expect(resolveRibbonInsertPosition(GEOMETRY, 9999)).toBe(4);
  });

  it('тотальность: пустая лента — 0, NaN — 0', () => {
    expect(resolveRibbonInsertPosition({ rowOffsetsPx: [32, 32], rowLineIds: [] }, 100)).toBe(0);
    expect(resolveRibbonInsertPosition(GEOMETRY, Number.NaN)).toBe(0);
  });
});

// ─── Автоскролл у краёв вьюпорта (№36; зоны и скорость — решение этапа) ─────

describe('ribbonAutoscrollSpeedPxPerTick: зоны краёв вьюпорта', () => {
  const VIEWPORT_H = 400;

  it('верхний край — вверх, нижний — вниз, середина — 0', () => {
    expect(ribbonAutoscrollSpeedPxPerTick(0, VIEWPORT_H)).toBe(
      -RIBBON_AUTOSCROLL_MAX_SPEED_PX_PER_TICK,
    );
    expect(ribbonAutoscrollSpeedPxPerTick(RIBBON_AUTOSCROLL_EDGE_ZONE_PX - 1, VIEWPORT_H)).toBe(
      -RIBBON_AUTOSCROLL_MAX_SPEED_PX_PER_TICK,
    );
    expect(ribbonAutoscrollSpeedPxPerTick(RIBBON_AUTOSCROLL_EDGE_ZONE_PX, VIEWPORT_H)).toBe(0);
    expect(ribbonAutoscrollSpeedPxPerTick(VIEWPORT_H / 2, VIEWPORT_H)).toBe(0);
    expect(
      ribbonAutoscrollSpeedPxPerTick(VIEWPORT_H - RIBBON_AUTOSCROLL_EDGE_ZONE_PX, VIEWPORT_H),
    ).toBe(0);
    expect(
      ribbonAutoscrollSpeedPxPerTick(VIEWPORT_H - RIBBON_AUTOSCROLL_EDGE_ZONE_PX + 1, VIEWPORT_H),
    ).toBe(RIBBON_AUTOSCROLL_MAX_SPEED_PX_PER_TICK);
    expect(ribbonAutoscrollSpeedPxPerTick(VIEWPORT_H, VIEWPORT_H)).toBe(
      RIBBON_AUTOSCROLL_MAX_SPEED_PX_PER_TICK,
    );
  });

  it('кастомные зона и скорость; тотальность: нулевая высота и NaN — 0', () => {
    expect(ribbonAutoscrollSpeedPxPerTick(10, 400, 100, 5)).toBe(-5);
    expect(ribbonAutoscrollSpeedPxPerTick(390, 400, 100, 5)).toBe(5);
    expect(ribbonAutoscrollSpeedPxPerTick(0, 0)).toBe(0);
    expect(ribbonAutoscrollSpeedPxPerTick(Number.NaN, VIEWPORT_H)).toBe(0);
    expect(ribbonAutoscrollSpeedPxPerTick(10, Number.NaN)).toBe(0);
  });

  it('константы этапа: зона 48 px, тик 16 мс, скорость 12 px/тик (≈720 px/с)', () => {
    expect(RIBBON_AUTOSCROLL_EDGE_ZONE_PX).toBe(48);
    expect(RIBBON_AUTOSCROLL_TICK_MS).toBe(16);
    expect(RIBBON_AUTOSCROLL_MAX_SPEED_PX_PER_TICK).toBe(12);
  });
});

// ─── resolveDeletionIntent: «Удалить выбранное» (№36, путь 2) ───────────────

describe('resolveDeletionIntent: вся строка — delete-line, диапазон — колонки', () => {
  /** Синтетическая таб-строка: контентные колонки без нот (решению важны id). */
  function makeTabLine(id: EntityId, columnIds: readonly EntityId[]): TabLine {
    return {
      kind: 'tab',
      id,
      columns: columnIds.map((columnId) => ({ id: columnId, kind: 'content', notes: [] })),
      tuning: [40, 45, 50, 55],
      texts: [],
    };
  }

  it('диапазон внутри строки — delete-selected-columns с явными id (№36)', () => {
    const line = makeTabLine('l0', ['c0', 'c1', 'c2', 'c3', 'c4']);
    const selection: ColumnRangeSelection = {
      kind: 'column-range',
      lineId: 'l0',
      columnIds: ['c1', 'c2', 'c3'],
    };
    expect(resolveDeletionIntent(selection, line)).toEqual({
      type: 'delete-selected-columns',
      lineId: 'l0',
      columnIds: ['c1', 'c2', 'c3'],
    });
  });

  it('диапазон покрывает все колонки — delete-line, строка целиком (№36)', () => {
    const line = makeTabLine('l0', ['c0', 'c1', 'c2', 'c3', 'c4']);
    const selection: ColumnRangeSelection = {
      kind: 'column-range',
      lineId: 'l0',
      columnIds: ['c0', 'c1', 'c2', 'c3', 'c4'],
    };
    expect(resolveDeletionIntent(selection, line)).toEqual({ type: 'delete-line', lineId: 'l0' });
  });

  it('пустая строка и диапазон длиннее строки — «>=» трактуется как вся строка (№36)', () => {
    // Тотальность (вырожденные входы — безопасные крайние значения): строка
    // без колонок валидатором не допускается, но решение не падает.
    const selection: ColumnRangeSelection = {
      kind: 'column-range',
      lineId: 'l0',
      columnIds: ['c0'],
    };
    expect(resolveDeletionIntent(selection, makeTabLine('l0', []))).toEqual({
      type: 'delete-line',
      lineId: 'l0',
    });
  });
});

// ─── resolveMoveContainerTarget: стыки контейнеров (Т2б, вариант А) ─────────

describe('resolveMoveContainerTarget: стыки-цели, no-op «на себя», промах', () => {
  // Ряды: l0 (2 системы: ряды 0–1), полоса [m0, m1] (ряд 2), l3 (ряд 3).
  const MOVE_GEOMETRY: RibbonGeometry = {
    rowOffsetsPx: [32, 132, 232, 332, 432],
    rowLineIds: ['l0', 'l0', 'b1', 'l3'],
    rowMemberIds: [[], [], ['m0', 'm1'], []],
  };

  it('хвост систем l0 (k=1, ряд 1): no-op на стыках 1..2, промах мимо ленты', () => {
    const ref = { lineId: 'l0', systemOrdinal: 1 };
    // tailStart = 1, tailEnd = 1 (одна захваченная система в двухрядной строке):
    // no-op = стыки 1 (над хвостом), 2 (сразу под ним).
    expect(resolveMoveContainerTarget(MOVE_GEOMETRY, ref, 150)?.isNoOp).toBe(true);
    expect(resolveMoveContainerTarget(MOVE_GEOMETRY, ref, 250)?.isNoOp).toBe(true);
    expect(resolveMoveContainerTarget(MOVE_GEOMETRY, ref, 50)?.isNoOp).toBe(false);
    expect(resolveMoveContainerTarget(MOVE_GEOMETRY, ref, 350)?.isNoOp).toBe(false);
    // Промахи: верхнее поле, хвост бумаги, NaN.
    expect(resolveMoveContainerTarget(MOVE_GEOMETRY, ref, 31)).toBeNull();
    expect(resolveMoveContainerTarget(MOVE_GEOMETRY, ref, 432)).toBeNull();
    expect(resolveMoveContainerTarget(MOVE_GEOMETRY, ref, Number.NaN)).toBeNull();
    // Чужой контейнер / ordinal за пределами ряда строки.
    expect(
      resolveMoveContainerTarget(MOVE_GEOMETRY, { lineId: 'nope', systemOrdinal: 0 }, 150),
    ).toBeNull();
    expect(
      resolveMoveContainerTarget(MOVE_GEOMETRY, { lineId: 'l0', systemOrdinal: 5 }, 150),
    ).toBeNull();
  });

  it('стык сразу за своим хвостом — no-op даже при другом владельце ряда ниже', () => {
    // Страховка контроллера (planMoveContainerTarget) отменяет только стыки
    // на самом источнике (owner === source && ordinal >= sourceOrdinal);
    // у стыка «сразу под своей последней системой» владелец ряда — ЧУЖОЙ
    // контейнер, и страховка его не отменяет. Единственная защита от
    // диспетчеризации такой «перестановки без визуального эффекта» (у хвоста
    // k>0 разрез даёт свежий id) — окно isNoOp резолвера
    // [tailStart..tailEnd+1]; гейт закреплён этим тестом (ревью Т2б).
    const TABS: RibbonGeometry = {
      rowOffsetsPx: [32, 132, 232, 332, 432],
      rowLineIds: ['l0', 'l0', 'l3', 'l3'],
      rowMemberIds: [[], [], [], []],
    };
    const tail = { lineId: 'l0', systemOrdinal: 1 };
    // Стык 2 — верхняя половина первой системы l3: no-op, хотя стык-цель —
    // чужой контейнер ({l3, ordinal 0}).
    const below = resolveMoveContainerTarget(TABS, tail, 250);
    expect(below?.isNoOp).toBe(true);
    expect(below?.targetRef).toEqual({ before: { lineId: 'l3', systemOrdinal: 0 } });
    expect(below?.boundaryYPx).toBe(232);
    // Вся строка (k=0): тот же стык — тоже no-op.
    expect(resolveMoveContainerTarget(TABS, { lineId: 'l0', systemOrdinal: 0 }, 250)?.isNoOp).toBe(
      true,
    );
    // Ровно за границей окна (стык 3 — нижняя половина ряда l3) — уже
    // настоящая перестановка.
    expect(resolveMoveContainerTarget(TABS, tail, 300)?.isNoOp).toBe(false);
  });

  it('стык пересчитывается в термины ленты: ряды таба, полосы и конец ленты', () => {
    const ref = { lineId: 'l0', systemOrdinal: 1 };
    // Стык 0 — перед первой системой l0: перед строкой (ordinal 0).
    const top = resolveMoveContainerTarget(MOVE_GEOMETRY, ref, 50);
    expect(top).toEqual({
      isNoOp: false,
      boundaryRowIndex: 0,
      boundaryYPx: 32,
      targetRef: { before: { lineId: 'l0', systemOrdinal: 0 } },
    });
    // Стык 2 — ряд полосы: id полосы, systemOrdinal = null.
    const band = resolveMoveContainerTarget(MOVE_GEOMETRY, ref, 250);
    expect(band?.targetRef).toEqual({ before: { lineId: 'b1', systemOrdinal: null } });
    expect(band?.boundaryYPx).toBe(232);
    // Стык 4 — конец ленты: before = null, y = последняя граница (№28).
    const end = resolveMoveContainerTarget(MOVE_GEOMETRY, ref, 400);
    expect(end?.targetRef).toEqual({ before: null });
    expect(end?.boundaryYPx).toBe(432);
    // Правило полстроки: нижняя половина ряда 3 (y > mid 382) — стык 4.
    expect(resolveMoveContainerTarget(MOVE_GEOMETRY, ref, 400)?.boundaryRowIndex).toBe(4);
    // Стык внутри многосистемной строки: перед системой 1 l0 — ordinal 1.
    const mid = resolveMoveContainerTarget(MOVE_GEOMETRY, { lineId: 'l3', systemOrdinal: 0 }, 120);
    expect(mid?.targetRef).toEqual({ before: { lineId: 'l0', systemOrdinal: 1 } });
  });

  it('текст-член одиночки: no-op на стыках своего ряда, пары — никогда', () => {
    // m0 — член ПАРЫ (ряд 2, два члена): любой стык отделяет его от соседа.
    expect(
      resolveMoveContainerTarget(MOVE_GEOMETRY, { lineId: 'm0', systemOrdinal: null }, 250)?.isNoOp,
    ).toBe(false);
    expect(
      resolveMoveContainerTarget(MOVE_GEOMETRY, { lineId: 'm0', systemOrdinal: null }, 150)?.isNoOp,
    ).toBe(false);
    const SINGLE: RibbonGeometry = {
      rowOffsetsPx: [32, 132, 232, 332],
      rowLineIds: ['l0', 'b1', 'l2'],
      rowMemberIds: [[], ['s0'], []],
    };
    // s0 — одиночка: стыки 1 (над своим рядом) и 2 (под ним) — «на себя».
    expect(
      resolveMoveContainerTarget(SINGLE, { lineId: 's0', systemOrdinal: null }, 150)?.isNoOp,
    ).toBe(true);
    expect(
      resolveMoveContainerTarget(SINGLE, { lineId: 's0', systemOrdinal: null }, 250)?.isNoOp,
    ).toBe(true);
    expect(
      resolveMoveContainerTarget(SINGLE, { lineId: 's0', systemOrdinal: null }, 60)?.isNoOp,
    ).toBe(false);
    expect(
      resolveMoveContainerTarget(SINGLE, { lineId: 's0', systemOrdinal: null }, 300)?.isNoOp,
    ).toBe(false);
    // Чужой id члена — null (тихая отмена).
    expect(
      resolveMoveContainerTarget(SINGLE, { lineId: 'mёртвый', systemOrdinal: null }, 150),
    ).toBeNull();
  });
});
