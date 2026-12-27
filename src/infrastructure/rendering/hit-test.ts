// Чистый hit-тест «тап → цель» (№5, №35): план уже содержит зоны тапа (hitZones
// plan.ts) в готовых px — здесь только поиск зоны, содержащей точку тапа.
// Никакой геометрии (№14): координаты приходят из плана, никакого фреймворка
// (R1/R3): чистая функция над планом, пригодная для экрана, превью и тестов.
//
// Слой Infrastructure (rendering): локальный словарь rendering поверх domain-id
// (№19); application-типов нет (R3: инфраструктура не импортирует вверх).

import type {
  HitZone,
  HitZoneTarget,
  NotebookDrawPlan,
  PxRect,
  RowFrameZone,
  RowResizeEdgeZone,
} from './plan';
import { RESIZE_EDGE_GRAB_WIDTH_PX } from './plan';

/**
 * Результат hit-теста: цель, вычисленная ПЛАНОМ (не приложением) — ячейка или
 * колонка (№5, №35); вне зон (поля, зазор над документом, текст-строки, зазор
 * под полосой системы) — null (№5: тап всегда разрешается ровно в одну цель,
 * «вне» — отказ от выбора, не цель).
 */
export type HitTestResult = HitZoneTarget | null;

/**
 * Точка тапа в px документа (канвы, №14): локальные координаты канвы = координаты
 * документа, потому что канва вмещает весь документ (plan.heightPx, №28).
 */
export interface HitTestPoint {
  readonly xPx: number;
  readonly yPx: number;
}

/** Точка внутри прямоугольника зоны: левый край/верх включительно, правый/низ — нет. */
function contains(rect: PxRect, point: HitTestPoint): boolean {
  return (
    point.xPx >= rect.xPx &&
    point.xPx < rect.xPx + rect.widthPx &&
    point.yPx >= rect.yPx &&
    point.yPx < rect.yPx + rect.heightPx
  );
}

/**
 * Hit-тест точки документа (№5, №35): тап в зону ячейки → ячейка (lineId/
 * columnId/stringIndex); тап в зону заголовка колонки (полоса колонки выше
 * первой струны, №35) → колонка; тап вне зон (поля документа, зазор под
 * полосой системы, текст-строки, зазор над документом) → null.
 *
 * Порядок проверки детерминирован: зоны плана идут в порядке построения
 * (системы и колонки слева направо, у колонки — заголовок, затем ячейки по
 * струнам); проверка — первый содержащий прямоугольник (№14: повторный вызов
 * на тех же входах даёт идентичный результат).
 *
 * Зоны не перекрываются (заголовок [верх−advance, первая струна), ячейки —
 * от середины зазора к соседней струне), поэтому «первая содержащая зона»
 * однозначна.
 *
 * @param plan план отрисовки (источник зон, №14)
 * @param point точка тапа в px документа
 * @returns цель выделения или null — см. HitTestResult
 */
export function hitTestPlan(plan: NotebookDrawPlan, point: HitTestPoint): HitTestResult {
  for (const zone of plan.hitZones) {
    if (contains(zone.rect, point)) {
      return zone.target;
    }
  }
  return null;
}

/**
 * Зоны плана, содержащие точку (для тестов и отладки): все, а не только первая —
 * перекрытие зон было бы дефектом геометрии плана, тесты пинят его отсутствие.
 */
export function hitTestPlanAll(plan: NotebookDrawPlan, point: HitTestPoint): readonly HitZone[] {
  return plan.hitZones.filter((zone) => contains(zone.rect, point));
}

/**
 * Hit-тест зоны захвата (ТЗ этапа 7 Т2, №36): точка внутри прямоугольника
 * рамки-контейнера (plan.rowFrameZones — по зоне на каждую систему
 * таб-строки и на каждого члена полосы текст-строк) → зона целиком
 * (lineId строки-владельца + rect рамки — единица драга, ревизия 2);
 * мимо всех рамок (зазоры «СОЗДАТЬ», межсистемные зазоры, краевые хвосты,
 * поля документа) — null. Отдельно от hitTestPlan: рамка — не зона
 * выделения (№5), её лонг-тап обслуживает жестовый слой захвата (Т2), а не
 * выбор цели. Зоны есть только в плане правки (гейт rowHandles, №40) —
 * план чтения зон не несёт и тест отвечает null. Порядок проверки —
 * порядок построения ленты; зоны не перекрываются (рамки соседних строк
 * и систем разнесены зазором ≥ minGapPx, §11.3), «первая содержащая»
 * однозначна — «палец на пунктире» невозможен: ни одна точка вертикали
 * рамки не принадлежит двум строкам. Детерминирована (№14).
 */
export function hitTestRowFrameZone(
  plan: NotebookDrawPlan,
  point: HitTestPoint,
): RowFrameZone | null {
  for (const zone of plan.rowFrameZones) {
    if (contains(zone.rect, point)) {
      return zone;
    }
  }
  return null;
}

/**
 * Hit-тест ручки вертикального ребра рамки (Т2а, этап 7, S7): точка в узкой
 * полосе захвата (RESIZE_EDGE_GRAB_WIDTH_PX, кромка — центр) на вертикали
 * рамки строки → зона ребра (lineId строки, ЧЬЯ длина меняется, и геометрия
 * сегмента — вход резолвера). Отдельно от hitTestPlan: ребро — не зона
 * выделения (№5), его обслуживает пан-жест размера; зоны есть только в
 * плане правки (гейт rowHandles, №40) — план чтения отвечает null. Зоны
 * стоят на кромках сегментов — над полосой захвата возможен перекрытие с
 * зоной рамки (hitTestRowFrameZone, Т2): приоритет ребра разрешает
 * ЖЕСТОВЫЙ слой — пан размера стартует первым (Simultaneous-компания, как
 * у захвата рамок Т2), захват лонг-тапом уступает движению от ребра.
 * Порядок проверки — порядок построения ленты; кромки не совпадают (сегменты
 * разнесены шириной ≥ минимума A8), «первая содержащая» однозначна.
 * Детерминирована (№14).
 */
export function hitTestRowResizeEdge(
  plan: NotebookDrawPlan,
  point: HitTestPoint,
): RowResizeEdgeZone | null {
  const halfWidthPx = RESIZE_EDGE_GRAB_WIDTH_PX / 2;
  for (const zone of plan.resizeEdgeHandles) {
    if (
      point.xPx >= zone.xPx - halfWidthPx &&
      point.xPx < zone.xPx + halfWidthPx &&
      point.yPx >= zone.yPx &&
      point.yPx < zone.yPx + zone.heightPx
    ) {
      return zone;
    }
  }
  return null;
}
