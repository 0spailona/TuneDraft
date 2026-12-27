// Чистые решения жестов ленты (№36, этап 6) — стадия 2 PARSE & VALIDATE
// конвейера (data-flow.md): сырые точки жеста → интенты и их параметры.
// Спеки: docs/specs/domains/editing/lines-and-gestures.md (drag, лонг-тап
// пустого места), docs/specs/architecture/data-flow.md. Корзина drag'а
// упразднена Т2 (этап 7) — механизм удаления строк будет заменён отдельным
// ТЗ; `move-line`/`resolveRibbonDrop` остаются чистыми функциями, из
// drag-пути UI в Т2 не вызываются (семантика drop — Т2б).
//
// Слой Application (R2): импортирует только Domain (EntityId, TabLine) и
// собственные типы слоя (./types); геометрия приходит структурно (таблицы
// границ строк плана — plan.ts, №28), типов рендеринга здесь нет. Все
// функции детерминированы (№14) и тотальны:
// вырожденные входы (пустая лента, NaN, чужой id) дают безопасные крайние
// значения, а не исключения — жест не должен ронять экран.

import type { EntityId, TabLine } from '../../domain/tabulature/types';
import type {
  ColumnRangeSelection,
  EditorIntent,
  MoveContainerRef,
  MoveContainerTargetRef,
} from './types';

// ─── Геометрия ленты (№28) ──────────────────────────────────────────────────

/**
 * Геометрия ленты, достаточная для решений жестов: таблицы границ строк
 * полного плана (№28). Строка i занимает [rowOffsetsPx[i], rowOffsetsPx[i + 1])
 * и отвечает rowLineIds[i]; границы не пересекаются, последняя равна высоте
 * документа. Потребитель (экран) передаёт поля готового плана —
 * единственный источник геометрии — план (№14), своя арифметика запрещена.
 */
export interface RibbonGeometry {
  readonly rowOffsetsPx: readonly number[];
  readonly rowLineIds: readonly EntityId[];
  /**
   * Члены полос по строкам (Т2а/Т2б): выровнено с rowLineIds, у таб-строки
   * список пуст. Нужен резолверу контейнеров: ряд полосы — один ряд плана
   * с 1..2 рамками-членами, стыки адресуются рядом, а захват — членом.
   * Поле опционально для совместимости вызовов старых тестов: отсутствует —
   * полос в геометрии нет (безопасный вырожденный вход).
   */
  readonly rowMemberIds?: readonly (readonly EntityId[])[];
}

// ─── Drag-перенос строки (№36) ──────────────────────────────────────────────

/** Решение drop'а drag'а (№36): один жест = ровно один интент или ничего. */
export interface RibbonDropDecision {
  /**
   * Позиция для move-line (№36): индекс по ленте ПОСЛЕ удаления строки
   * (контракт moveLine, №36) — 0..lines.length - 1.
   */
  readonly toPosition: number;
  /**
   * Дроп «на месте»: целевая позиция совпадает с текущим индексом строки —
   * порядок ленты не меняется, интент не диспетчеризуется вовсе (история
   * и карман не пишутся — мутации нет, №25/№26).
   */
  readonly isNoOp: boolean;
  /**
   * y линии вставки в координатах ДОКУМЕНТА до мутации (№28): граница между
   * строками, на которой встанет переносимая строка, — для плавающей линии
   * вставки drag'а (№36).
   */
  readonly boundaryYPx: number;
}

/**
 * Решение drop'а переноса (№36): в какую позицию встанет строка и где
 * рисовать линию вставки. Промах мимо ленты — точка выше первой строки
 * (верхнее поле документа) или ниже последней (хвост бумаги под документом) —
 * даёт null: строка возвращается на место БЕЗ мутации (история и карман
 * не пишутся, №36). NaN в точке — тоже промах (сравнения ложны).
 *
 * Точка внутри полосы строки делит её пополам: верхняя половина — вставка
 * ПЕРЕД строкой, нижняя — ПОСЛЕ (позиция «между соседними строками», №36).
 * Позиция пересчитывается в индексацию move-line (после удаления строки):
 * зазоры до текущего индекса строки не сдвигаются, после — на 1.
 *
 * @param geometry таблицы границ строк полного плана (№28)
 * @param draggedLineId переносимая строка (живая в ленте — иначе null)
 * @param pointerYPx точка отпускания в px документа
 * @returns решение drop'а или null — промах мимо ленты
 */
export function resolveRibbonDrop(
  geometry: RibbonGeometry,
  draggedLineId: EntityId,
  pointerYPx: number,
): RibbonDropDecision | null {
  const { rowOffsetsPx, rowLineIds } = geometry;
  const rowCount = rowLineIds.length;
  if (rowCount === 0) {
    return null;
  }
  const from = rowLineIds.indexOf(draggedLineId);
  if (from === -1) {
    return null;
  }
  const ribbonTopPx = rowOffsetsPx[0];
  const ribbonBottomPx = rowOffsetsPx[rowCount];
  if (!(pointerYPx >= ribbonTopPx && pointerYPx < ribbonBottomPx)) {
    return null;
  }
  // Полоса строки, в которой отпустили палец: строки идут топ-даун без
  // пересечений (№28) — первый rowOffsets[i + 1] правее точки.
  let targetRow = rowCount - 1;
  for (let index = 0; index < rowCount; index += 1) {
    if (pointerYPx < rowOffsetsPx[index + 1]) {
      targetRow = index;
      break;
    }
  }
  const midRowPx = (rowOffsetsPx[targetRow] + rowOffsetsPx[targetRow + 1]) / 2;
  // Зазор в исходной нумерации: перед строкой targetRow или после неё.
  const boundary = pointerYPx < midRowPx ? targetRow : targetRow + 1;
  // Перевод в индексацию move-line (после удаления строки): зазоры до
  // текущего индекса сохраняют номер, после — сдвигаются на 1.
  const toPosition = boundary <= from ? boundary : boundary - 1;
  return {
    toPosition,
    isNoOp: toPosition === from,
    boundaryYPx: rowOffsetsPx[boundary],
  };
}

// ─── Drop контейнера — реструктуризация строк (Т2б, вариант А) ──────────────

/**
 * Решение drop'а контейнера (Т2б): в какой стык между контейнерами встанет
 * хвост систем и является ли drop «на себя». Точки-стыки — границы рядов
 * плана (rowOffsetsPx, №28): правило полстроки resolveRibbonDrop (№36) —
 * верхняя половина ряда = стык перед ним, нижняя = перед следующим
 * (0..rowCount; rowCount — конец ленты). Промах мимо ленты (верхнее поле,
 * хвост бумаги, NaN) и чужой containerRef — null: тихая отмена без мутации.
 *
 * No-op «drop на себя» (мутации нет, дисциплина controller:242): стык,
 * оставляющий порядок рядов прежним. У таб-контейнера хвост — системы
 * ordinal..n строки (ряды tailStart..tailEnd): стык b не меняет порядок,
 * пока tailStart ≤ b ≤ tailEnd + 1 — перед хвостом (b = tailStart), между
 * его рядами (внутри) или сразу за ним (b = tailEnd + 1 — его место).
 * У текст-члена-одиночки то же правило для его ряда; член ПАРЫ (Т2а)
 * при любом стыке отделяется от соседа — порядок рядов меняется всегда.
 *
 * targetRef пересчитывает стык в термины ленты (№19): ряд таб-строки —
 * { lineId строки, systemOrdinal = число рядов этой строки выше стыка }
 * (стык может проходить внутри многосистемной строки), ряд полосы —
 * { id полосы, systemOrdinal = null }, конец ленты — before = null.
 *
 * @param geometry таблицы рядов полного плана (№28) + члены полос
 * @param containerRef захваченный контейнер (зона захвата, Т2): systemOrdinal
 *   — номер системы (0..n) у таб-строки, null — текст-член полосы (lineId —
 *   id члена)
 * @param pointerYPx точка отпускания в px документа
 * @returns решение drop'а или null — промах мимо ленты / чужой контейнер
 */
export interface MoveContainerDecision {
  /** Drop «на себя»: порядок рядов не меняется — интент не диспетчеризуется. */
  readonly isNoOp: boolean;
  /** Стык «перед рядом» boundaryRowIndex: 0..rowCount (rowCount — конец). */
  readonly boundaryRowIndex: number;
  /** y линии вставки в px документа до мутации (№28) = rowOffsetsPx[b]. */
  readonly boundaryYPx: number;
  /** Стык-цель в терминах ленты (№19) — тело интента move-container. */
  readonly targetRef: MoveContainerTargetRef;
}

export function resolveMoveContainerTarget(
  geometry: RibbonGeometry,
  containerRef: MoveContainerRef,
  pointerYPx: number,
): MoveContainerDecision | null {
  const { rowOffsetsPx, rowLineIds } = geometry;
  const membersByRow = geometry.rowMemberIds ?? [];
  const rowCount = rowLineIds.length;
  if (rowCount === 0) {
    return null;
  }
  // Ряды движущегося контейнера: у таб-контейнера — хвост систем строки
  // (ряды строки идут подряд, №28: [tailStart..tailEnd]); у текст-члена —
  // ряд его полосы (контейнер один, «хвоста» нет).
  let tailStart: number;
  let tailEnd: number;
  let bandMemberCount = 0;
  if (containerRef.systemOrdinal === null) {
    const row = membersByRow.findIndex((members) => members.includes(containerRef.lineId));
    if (row === -1) {
      return null;
    }
    tailStart = row;
    tailEnd = row;
    bandMemberCount = membersByRow[row].length;
  } else {
    const start = rowLineIds.indexOf(containerRef.lineId);
    if (start === -1) {
      return null;
    }
    let end = start;
    while (end + 1 < rowCount && rowLineIds[end + 1] === containerRef.lineId) {
      end += 1;
    }
    const ordinal = containerRef.systemOrdinal;
    if (!Number.isInteger(ordinal) || ordinal < 0 || start + ordinal > end) {
      return null;
    }
    tailStart = start + ordinal;
    tailEnd = end;
  }
  // Точка вне ленты — промах (сравнения с NaN ложны, №36).
  const ribbonTopPx = rowOffsetsPx[0];
  const ribbonBottomPx = rowOffsetsPx[rowCount];
  if (!(pointerYPx >= ribbonTopPx && pointerYPx < ribbonBottomPx)) {
    return null;
  }
  // Ряд с точкой и правило полстроки (№36): верхняя половина — стык перед
  // рядом, нижняя — перед следующим (0..rowCount).
  let targetRow = rowCount - 1;
  for (let index = 0; index < rowCount; index += 1) {
    if (pointerYPx < rowOffsetsPx[index + 1]) {
      targetRow = index;
      break;
    }
  }
  const midRowPx = (rowOffsetsPx[targetRow] + rowOffsetsPx[targetRow + 1]) / 2;
  const boundary = pointerYPx < midRowPx ? targetRow : targetRow + 1;
  // No-op: стык оставляет порядок рядов прежним (член пары — никогда:
  // любой стык отделяет его от соседа).
  const isNoOp = bandMemberCount >= 2 ? false : boundary >= tailStart && boundary <= tailEnd + 1;
  // Стык в терминах ленты: ряд таб-строки — id строки + номер системы
  // (ряды строки подряд), ряд полосы — id полосы, конец ленты — null.
  let before: MoveContainerRef | null = null;
  if (boundary < rowCount) {
    const rowId = rowLineIds[boundary];
    const isBandRow = (membersByRow[boundary]?.length ?? 0) > 0;
    if (isBandRow) {
      before = { lineId: rowId, systemOrdinal: null };
    } else {
      const firstRowOfLine = rowLineIds.indexOf(rowId);
      before = { lineId: rowId, systemOrdinal: boundary - firstRowOfLine };
    }
  }
  return {
    isNoOp,
    boundaryRowIndex: boundary,
    boundaryYPx: rowOffsetsPx[boundary],
    targetRef: { before },
  };
}

// ─── Лонг-тап пустого места → позиция вставки текст-строки (№36) ────────────

/**
 * Позиция вставки текст-строки по точке лонг-тапа пустого места (№36,
 * решение 2: вставка в место нажатия, между соседними строками). Полоса
 * строки делится пополам: верхняя половина — вставка ПЕРЕД строкой
 * (позиция = индекс строки), нижняя — ПОСЛЕ (= индекс + 1); тап в нижней
 * половине последней строки и в хвосте бумаги — вставка в конец ленты
 * (= lines.length, контракт insertLine, №36), в верхнем поле документа —
 * в самое начало (0). Тотальна: пустая лента — 0, NaN — 0 (безопасный
 * fallback; точка тапа всегда в координатах канвы).
 *
 * @param geometry таблицы границ строк полного плана (№28)
 * @param pointerYPx точка лонг-тапа в px документа
 * @returns позиция для insert-text-line (0..lines.length)
 */
export function resolveRibbonInsertPosition(geometry: RibbonGeometry, pointerYPx: number): number {
  const { rowOffsetsPx, rowLineIds } = geometry;
  const rowCount = rowLineIds.length;
  if (rowCount === 0 || !(pointerYPx >= rowOffsetsPx[0])) {
    return 0;
  }
  if (pointerYPx >= rowOffsetsPx[rowCount]) {
    return rowCount;
  }
  let targetRow = rowCount - 1;
  for (let index = 0; index < rowCount; index += 1) {
    if (pointerYPx < rowOffsetsPx[index + 1]) {
      targetRow = index;
      break;
    }
  }
  const midRowPx = (rowOffsetsPx[targetRow] + rowOffsetsPx[targetRow + 1]) / 2;
  return pointerYPx < midRowPx ? targetRow : targetRow + 1;
}

// ─── Автоскролл при drag'е (№36) ────────────────────────────────────────────

/** Зона у края вьюпорта, включающая автоскролл (№36; размер — решение этапа). */
export const RIBBON_AUTOSCROLL_EDGE_ZONE_PX = 48;

/** Период тика автоскролла (№36): один кадр при 60 fps. */
export const RIBBON_AUTOSCROLL_TICK_MS = 16;

/** Скорость автоскролла за тик (№36): 12 px ≈ 720 px/с — читаемый темп. */
export const RIBBON_AUTOSCROLL_MAX_SPEED_PX_PER_TICK = 12;

/**
 * Скорость автоскролла drag'а у верхнего/нижнего края вьюпорта (№36):
 * точка в зоне края — полная скорость (вверх у верхнего края — отрицательная,
 * вниз у нижнего — положительная), вне зон — 0. Плоская скорость сознательна:
 * точка уже в зоне края — плавный разгон не читается на скорости жеста.
 * Тотальна: нулевая/отрицательная высота вьюпорта и NaN — 0 (без скролла).
 *
 * @param viewportYPx точка жеста в координатах ВЬЮПОРТА (px документа − scrollY)
 * @param viewportHeightPx высота вьюпорта скролла, px
 * @param edgeZonePx размер зоны края (по умолчанию RIBBON_AUTOSCROLL_EDGE_ZONE_PX)
 * @param maxSpeedPxPerTick скорость за тик (по умолчанию
 *   RIBBON_AUTOSCROLL_MAX_SPEED_PX_PER_TICK)
 * @returns скорость за тик в px: отрицательная — вверх, 0 — нет, положительная — вниз
 */
export function ribbonAutoscrollSpeedPxPerTick(
  viewportYPx: number,
  viewportHeightPx: number,
  edgeZonePx: number = RIBBON_AUTOSCROLL_EDGE_ZONE_PX,
  maxSpeedPxPerTick: number = RIBBON_AUTOSCROLL_MAX_SPEED_PX_PER_TICK,
): number {
  if (!(viewportHeightPx > 0)) {
    return 0;
  }
  if (viewportYPx < edgeZonePx) {
    return -maxSpeedPxPerTick;
  }
  if (viewportYPx > viewportHeightPx - edgeZonePx) {
    return maxSpeedPxPerTick;
  }
  return 0;
}

// ─── «Удалить выбранное» (№36, путь 2) ──────────────────────────────────────

/**
 * Решение кнопки «Удалить выбранное» (№36; 2-й тур ревью этапа 6, находка
 * 1а): диапазон, покрывающий все колонки таб-строки, — удаляется строка
 * целиком (delete-line, каскад №19), любой другой — только колонки диапазона
 * (delete-selected-columns, соседние такты целы). Выбор исхода — чистое
 * решение стадии 2 конвейера: экран лишь резолвит цель по id и
 * диспетчеризует готовый интент — решающая ветвление живёт здесь, а не в
 * клее, и покрыта тестами напрямую. Тотальна: line — уже суженная
 * таб-строка (вызывающий код резолвит по selection.lineId); вырожденная
 * строка без колонок трактуется как «вся строка» («>=», как и в прежнем
 * клее экрана — страховка от диапазона длиннее строки).
 */
export function resolveDeletionIntent(
  selection: ColumnRangeSelection,
  line: TabLine,
): EditorIntent {
  if (selection.columnIds.length >= line.columns.length) {
    return { type: 'delete-line', lineId: selection.lineId };
  }
  return {
    type: 'delete-selected-columns',
    lineId: selection.lineId,
    columnIds: selection.columnIds,
  };
}
