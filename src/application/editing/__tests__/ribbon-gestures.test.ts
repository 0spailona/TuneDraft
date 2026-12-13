// Тесты чистых решений жестов ленты (№36, этап 6): drop drag'а — позиция
// move-line в пост-удалении нумерации, no-op «на месте», промах мимо ленты
// (возврат без мутации); позиция вставки лонг-тапа пустого места (решение 2:
// между соседними строками); скорость автоскролла у краёв вьюпорта;
// попадание в корзину; «Удалить выбранное» (2-й тур ревью, находка 1а:
// вся строка — delete-line, иначе delete-selected-columns). Геометрия —
// синтетическая таблица границ строк (№28):
// решения не знают ни плана, ни платформы. Контракт конвейера для этих
// интентов (ровно одна мутация, undo ≤ 3) покрыт controller.test.ts (этап 6,
// «перенос и удаление строк» и «новые интенты строк»).

import {
  isRibbonTrashHit,
  RIBBON_AUTOSCROLL_EDGE_ZONE_PX,
  RIBBON_AUTOSCROLL_MAX_SPEED_PX_PER_TICK,
  RIBBON_AUTOSCROLL_TICK_MS,
  resolveDeletionIntent,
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

// ─── isRibbonTrashHit: попадание в корзину (№36) ────────────────────────────

describe('isRibbonTrashHit: вертикальная зона корзины у нижнего края', () => {
  const TRASH = { xPx: 184, yPx: 304, widthPx: 132, heightPx: 72 };

  it('точка в полосе корзины — попадание, вне по вертикали — мимо', () => {
    expect(isRibbonTrashHit(304, TRASH)).toBe(true);
    expect(isRibbonTrashHit(375, TRASH)).toBe(true);
    expect(isRibbonTrashHit(303, TRASH)).toBe(false);
    expect(isRibbonTrashHit(376, TRASH)).toBe(false);
    expect(isRibbonTrashHit(Number.NaN, TRASH)).toBe(false);
  });

  it('не измеренный прямоугольник (null) — не попадание', () => {
    expect(isRibbonTrashHit(310, null)).toBe(false);
  });

  it('горизонталь не ограничена: жест вертикальный, зона — вся полоса края', () => {
    expect(isRibbonTrashHit(310, { ...TRASH, xPx: 0, widthPx: 0 })).toBe(true);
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
