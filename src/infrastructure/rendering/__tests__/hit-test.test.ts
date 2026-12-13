// Тесты чистого hit-теста «тап → цель» (№5, №35): тап в центр существующей
// ячейки возвращает её lineId/columnId/stringIndex; тап в верхнюю зону колонки
// (заголовок, №35) — колонку; тап вне полос систем/документа — null. Геометрия
// плана — фиксированным advancePx на demo-фикстуре, координаты тапа — из
// тех же слагаемых, что в плане (сдвиг центрирования №23 + отступ ключа №36
// + x колонок layout, верх документа №32 + высоты строк ленты), не хардкодом.

import type { EntityId, Notebook, TabLine } from '../../../domain/tabulature/types';
import { layoutNotebook } from '../../../domain/layout-engine';
import { demoNotebookFixture } from '../../../domain/layout-engine/fixtures';
import { bandedNotebookFixture } from '../../../domain/tabulature/fixtures';
import {
  hitTestPlan,
  hitTestPlanAll,
  hitTestRowBandFrame,
  hitTestRowHandle,
  hitTestRowResizeEdge,
} from '../hit-test';
import { buildNotebookDrawPlan } from '../plan';
import { RESIZE_EDGE_GRAB_WIDTH_PX } from '../plan';
import type {
  CellTarget,
  DrawPrimitive,
  NotebookDrawPlan,
  RowBandFramePrimitive,
  RowResizeEdgeZone,
  TextLineMeasurer,
} from '../plan';
import { theme } from '../theme';

// ─── Помощники ──────────────────────────────────────────────────────────────

/** Фейк-measurer: 10 px за символ, без платформы (как в plan.test.ts). */
const fakeMeasurer: TextLineMeasurer = {
  measureTextWidthPx: (text) => text.length * 10,
};

/** ФИКСИРОВАННЫЙ advancePx — единица перевода символов движка в px (№32). */
const ADVANCE_PX = 10;
const LAYOUT_WIDTH_CHARS = 50;
const WIDTH_PX = 500;

/** Слагаемые x плана: сдвиг центрирования (№23) + левый резерв — метки строя (№2). */
const LEFT_OFFSET_PX = (WIDTH_PX - (theme.tuningLabelGapPx + ADVANCE_PX + 42 * ADVANCE_PX)) / 2;
/** Верхний отступ документа (№7, №32). */
const DOC_TOP_PX = theme.documentTopPaddingPx;
/** Высота строки текст-строки: строки переноса · lineHeight + 2·отступ (№32). */
const TEXT_LINE_HEIGHT_PX = theme.fonts.textLine.lineHeight + 2 * theme.textLinePaddingPx;

interface DemoContext {
  readonly notebook: Notebook;
  readonly tabA: TabLine;
  readonly plan: ReturnType<typeof buildNotebookDrawPlan>;
}

/** Стандартный вход: demo-тетрадь, layout на 50 символов, план на 500 px. */
function buildDemo(): DemoContext {
  const notebook = demoNotebookFixture();
  const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
  const plan = buildNotebookDrawPlan(notebook, layout, {
    theme,
    advancePx: ADVANCE_PX,
    widthPx: WIDTH_PX,
    measurer: fakeMeasurer,
  });
  const first = notebook.lines[1];
  if (first === undefined || first.kind !== 'tab') {
    throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
  }
  return { notebook, tabA: first, plan };
}

/** Центр ячейки струна×колонка таб-строки A: из слагаемых плана, не хардкод. */
function cellCenter(context: DemoContext, columnModelIndex: number, stringIndex: number) {
  const { tabA, plan } = context;
  const columnId = tabA.columns[columnModelIndex].id;
  const zone = plan.hitZones.find(
    (entry) => entry.target.kind === 'cell' && entry.target.columnId === columnId,
  );
  if (zone === undefined) {
    throw new Error(`в плане нет зоны ячейки колонки ${columnId}`);
  }
  const cellZones = plan.hitZones.filter(
    (entry) => entry.target.kind === 'cell' && entry.target.columnId === columnId,
  );
  const targetZone = cellZones[stringIndex];
  if (targetZone === undefined) {
    throw new Error(`в плане нет зоны ячейки струны ${stringIndex} колонки ${columnId}`);
  }
  void zone;
  return {
    xPx: targetZone.rect.xPx + targetZone.rect.widthPx / 2,
    yPx: targetZone.rect.yPx + targetZone.rect.heightPx / 2,
  };
}

// ─── (a) Тап в ячейку ───────────────────────────────────────────────────────

describe('(a) тап в центр существующей ячейки (№5, №20)', () => {
  it('возвращает lineId/columnId/stringIndex ячейки', () => {
    const context = buildDemo();
    const point = cellCenter(context, 0, 3);
    const hit = hitTestPlan(context.plan, point);
    expect(hit).not.toBeNull();
    expect(hit?.kind).toBe('cell');
    if (hit === null || hit.kind !== 'cell') {
      return;
    }
    expect(hit.lineId).toBe(context.tabA.id);
    expect(hit.columnId).toBe(context.tabA.columns[0].id);
    // Зоны идут по линиям сверху вниз: четвёртая — нижняя линия, после
    // переворота (низкая внизу, №2) она несёт модельную струну 0 (E1).
    expect(hit.stringIndex).toBe(0);
  });

  it('пустая ячейка (пауза, №20) выбирается так же, как занятая', () => {
    const context = buildDemo();
    // Колонка 1 таб-строки B (короткая, 4 колонки) занята только на модельной
    // струне 2: верхняя линия (после переворота — модельная струна 3, низкая
    // внизу, №2) свободна.
    const tabB = context.notebook.lines[3];
    if (tabB === undefined || tabB.kind !== 'tab') {
      throw new Error('фикстура сломана: четвёртая строка ленты — не таб-строка');
    }
    const columnId = tabB.columns[1].id;
    const zones = context.plan.hitZones.filter(
      (entry) => entry.target.kind === 'cell' && entry.target.columnId === columnId,
    );
    const zone = zones[0];
    if (zone === undefined) {
      throw new Error('в плане нет зоны верхней струны колонки 1 таб-строки B');
    }
    const hit = hitTestPlan(context.plan, {
      xPx: zone.rect.xPx + zone.rect.widthPx / 2,
      yPx: zone.rect.yPx + zone.rect.heightPx / 2,
    });
    expect(hit?.kind).toBe('cell');
    if (hit === null || hit.kind !== 'cell') {
      return;
    }
    expect(hit.lineId).toBe(tabB.id);
    expect(hit.columnId).toBe(columnId);
    expect(hit.stringIndex).toBe(3);
  });
});

// ─── (b) Тап в зону заголовка колонки ───────────────────────────────────────

describe('(b) тап в верхнюю зону колонки возвращает колонку (№35)', () => {
  it('тап над первой струной в пределах колонки — kind column, те же lineId/columnId', () => {
    const context = buildDemo();
    const columnId = context.tabA.columns[2].id;
    const header = context.plan.hitZones.find(
      (entry) => entry.target.kind === 'column' && entry.target.columnId === columnId,
    );
    expect(header).toBeDefined();
    if (header === undefined || header.target.kind !== 'column') {
      return;
    }
    // Тап в центр зоны заголовка: полоса колонки выше первой струны (№35).
    const hit = hitTestPlan(context.plan, {
      xPx: header.rect.xPx + header.rect.widthPx / 2,
      yPx: header.rect.yPx + header.rect.heightPx / 2,
    });
    expect(hit?.kind).toBe('column');
    if (hit === null || hit.kind !== 'column') {
      return;
    }
    expect(hit.lineId).toBe(context.tabA.id);
    expect(hit.columnId).toBe(columnId);
  });

  it('зона заголовка — ровно один символ advance над верхней линией струн', () => {
    const context = buildDemo();
    for (const entry of context.plan.hitZones) {
      if (entry.target.kind !== 'column') {
        continue;
      }
      expect(entry.rect.heightPx).toBe(ADVANCE_PX);
      // Низ заголовка лежит НА верхней линии струн его системы: ищем линию
      // по y и пиним её модельную струну — верхняя линия несёт последнюю
      // модельную струну (низкая внизу, №2; при 4 струнах это струна 3).
      const bottomYPx = entry.rect.yPx + entry.rect.heightPx;
      const topLine = context.plan.primitives.find(
        (primitive) =>
          primitive.kind === 'stringLine' &&
          primitive.lineId === entry.target.lineId &&
          primitive.yPx === bottomYPx,
      );
      expect(topLine).toBeDefined();
      if (topLine !== undefined && topLine.kind === 'stringLine') {
        expect(topLine.stringIndex).toBe(3);
      }
    }
  });
});

// ─── (c) Тап вне документа ──────────────────────────────────────────────────

describe('(c) тап вне полос систем/документа возвращает null (№5)', () => {
  it('вне документа (левее полосы, ниже документа, над документом) — null', () => {
    const context = buildDemo();
    // Левее блока систем: зона отступа ключа не содержит зон (зоны начинаются
    // с левого края полосы, отступ ключа — вне, №36).
    expect(hitTestPlan(context.plan, { xPx: 1, yPx: DOC_TOP_PX + 50 })).toBeNull();
    // Над документом (верхний отступ №7 — поля, не зона).
    expect(hitTestPlan(context.plan, { xPx: WIDTH_PX / 2, yPx: DOC_TOP_PX - 5 })).toBeNull();
    // Ниже документа.
    expect(
      hitTestPlan(context.plan, { xPx: WIDTH_PX / 2, yPx: context.plan.heightPx + 10 }),
    ).toBeNull();
  });

  it('текст-строка ленты, отступ ключа и верхний отступ документа — null', () => {
    const context = buildDemo();
    // Слот текст-строки (строка 0 «Разминка…»): зон там нет — тап по тексту
    // не выбирает ни ячейку, ни колонку (№35: цели — ячейки и колонки).
    const textRowMidYPx = DOC_TOP_PX + TEXT_LINE_HEIGHT_PX / 2;
    expect(hitTestPlan(context.plan, { xPx: WIDTH_PX / 2, yPx: textRowMidYPx })).toBeNull();
    // Отступ ключа (№36) левее полосы систем: зоны начинаются с полосы.
    const anyStringYPx = DOC_TOP_PX + TEXT_LINE_HEIGHT_PX;
    expect(hitTestPlan(context.plan, { xPx: LEFT_OFFSET_PX + 5, yPx: anyStringYPx })).toBeNull();
    // Верхний отступ документа (№7) — поля тетради, не зона.
    expect(hitTestPlan(context.plan, { xPx: WIDTH_PX / 2, yPx: DOC_TOP_PX - 5 })).toBeNull();
  });
});

// ─── (d) Детерминированность и целостность зон ──────────────────────────────

describe('(d) hit-тест детерминирован, зоны плана не перекрываются (№14, №5)', () => {
  it('повторный вызов на тех же входах даёт идентичный результат (№14)', () => {
    const context = buildDemo();
    const point = cellCenter(context, 4, 2);
    const first = hitTestPlan(context.plan, point);
    const second = hitTestPlan(context.plan, point);
    expect(second).toEqual(first);
  });

  it('ни одна точка не попадает больше чем в одну зону (№5: ровно одна цель)', () => {
    const context = buildDemo();
    // Сэмплируем сеткой внутри и вокруг блока систем: перекрытие зон — дефект
    // геометрии плана, а не hit-теста.
    for (let x = 0; x <= WIDTH_PX; x += 5) {
      for (let y = 0; y <= context.plan.heightPx; y += 5) {
        const point = { xPx: x, yPx: y };
        const matches = hitTestPlanAll(context.plan, point);
        expect(matches.length).toBeLessThanOrEqual(1);
      }
    }
  });

  it('границы зон: тап ровно на левом краю/верху зоны — попадание, на правом/нижнем — нет', () => {
    const context = buildDemo();
    const zone = context.plan.hitZones.find((entry) => entry.target.kind === 'cell');
    expect(zone).toBeDefined();
    if (zone === undefined || zone.target.kind !== 'cell') {
      return;
    }
    const target: CellTarget = zone.target;
    const leftTop = hitTestPlan(context.plan, { xPx: zone.rect.xPx, yPx: zone.rect.yPx });
    expect(leftTop).toEqual(target);
    const rightEdge = hitTestPlan(context.plan, {
      xPx: zone.rect.xPx + zone.rect.widthPx,
      yPx: zone.rect.yPx,
    });
    expect(rightEdge).not.toEqual(target);
  });
});

// ─── (e) Ручки строк (№36): hit-тест drag/удаления ──────────────────────────

describe('(e) hit-тест ручки строки (№36)', () => {
  it('точка в прямоугольнике ключа 𝄢 таб-строки — ручка этой строки', () => {
    const { plan } = buildDemo();
    const tabHandle = plan.rowHandles.find((handle) => handle.kind === 'tab');
    if (tabHandle === undefined) {
      throw new Error('в плане нет ручки таб-строки');
    }
    const point = {
      xPx: tabHandle.rect.xPx + tabHandle.rect.widthPx / 2,
      yPx: tabHandle.rect.yPx + tabHandle.rect.heightPx / 2,
    };
    const hit = hitTestRowHandle(plan, point);
    expect(hit?.lineId).toBe(tabHandle.lineId);
    expect(hit?.kind).toBe('tab');
  });

  it('точка в полоске текст-строки — ручка текст-строки', () => {
    const { plan } = buildDemo();
    const textHandle = plan.rowHandles.find((handle) => handle.kind === 'text');
    if (textHandle === undefined) {
      throw new Error('в плане нет ручки текст-строки');
    }
    const point = { xPx: textHandle.rect.xPx + 1, yPx: textHandle.rect.yPx + 1 };
    const hit = hitTestRowHandle(plan, point);
    expect(hit?.lineId).toBe(textHandle.lineId);
    expect(hit?.kind).toBe('text');
  });

  it('мимо ручек — null; ручка не является зоной выделения (№5)', () => {
    const { plan } = buildDemo();
    const handle = plan.rowHandles[0];
    const outside = { xPx: handle.rect.xPx + handle.rect.widthPx + 5, yPx: handle.rect.yPx + 1 };
    expect(hitTestRowHandle(plan, outside)).toBeNull();
    // Точка ВНУТРИ ручки отдаёт ручку, но не цель выделения: тап/лонг-тап по
    // ручке обслуживает drag строк (№36), а не выбор ячейки/колонки.
    const inside = { xPx: handle.rect.xPx + 1, yPx: handle.rect.yPx + 1 };
    expect(hitTestRowHandle(plan, inside)).not.toBeNull();
    expect(hitTestPlan(plan, inside)).toBeNull();
  });

  it('точка в зоне второй/третьей системы — ручка той же таб-строки', () => {
    const { plan, tabA } = buildDemo();
    const lineZones = plan.rowHandles.filter(
      (handle) => handle.kind === 'tab' && handle.lineId === tabA.id,
    );
    // Демо-строка A — широкая: минимум три системы, у каждой своя зона-ручка
    // (полоса струн системы в жёлобе; ключ-глиф удалён из отрисовки
    // правкой 2026-12-05, hit-геометрия сохранена).
    expect(lineZones.length).toBeGreaterThanOrEqual(3);
    for (const systemOrdinal of [1, 2]) {
      const zone = lineZones[systemOrdinal];
      expect(zone).toBeDefined();
      const point = {
        xPx: (zone?.rect.xPx ?? 0) + (zone?.rect.widthPx ?? 0) / 2,
        yPx: (zone?.rect.yPx ?? 0) + (zone?.rect.heightPx ?? 0) / 2,
      };
      const hit = hitTestRowHandle(plan, point);
      expect(hit?.lineId).toBe(tabA.id);
      expect(hit?.kind).toBe('tab');
    }
  });

  it('детерминизм (№14): повторный вызов — тот же результат', () => {
    const { plan } = buildDemo();
    const handle = plan.rowHandles[1];
    const point = { xPx: handle.rect.xPx + 1, yPx: handle.rect.yPx + 1 };
    expect(hitTestRowHandle(plan, point)).toEqual(hitTestRowHandle(plan, point));
  });
});

// ─── (f) Рамка строки-контейнера (Т2а, этап 7, S1): hit-тест меню строки ────

describe('(f) hit-тест пунктирной рамки контейнера (Т2а, этап 7, S1)', () => {
  /** Рамка строки по lineId из примитивов плана. */
  function frameOfLine(plan: DemoContext['plan'], lineId: EntityId): RowBandFramePrimitive {
    const frame = plan.primitives.find(
      (primitive): primitive is Extract<DrawPrimitive, { kind: 'rowBandFrame' }> =>
        primitive.kind === 'rowBandFrame' && primitive.lineId === lineId,
    );
    if (frame === undefined) {
      throw new Error(`в плане нет рамки строки ${lineId}`);
    }
    return frame;
  }

  it('точка внутри рамки текст-строки — рамка этой строки', () => {
    const context = buildDemo();
    // Полоса (Т2а S4): рамки носят id строк полосы (layout разворачивает
    // полосу в записи своих строк).
    const band = context.notebook.lines.find((entry) => entry.kind === 'text-band');
    if (band === undefined || band.kind !== 'text-band' || band.lines.length === 0) {
      throw new Error('фикстура сломана: в тетради нет полосы текст-строк');
    }
    const textLine = band.lines[0];
    if (textLine === undefined) {
      throw new Error('фикстура сломана: в полосе нет строк');
    }
    const frame = frameOfLine(context.plan, textLine.id);
    const hit = hitTestRowBandFrame(context.plan, {
      xPx: frame.xPx + frame.widthPx / 2,
      yPx: frame.yPx + frame.heightPx / 2,
    });
    expect(hit).not.toBeNull();
    expect(hit?.lineId).toBe(textLine.id);
    expect(hit?.kind).toBe('rowBandFrame');
  });

  it('точка внутри рамки таб-системы — рамка этой системы (той же строки)', () => {
    const context = buildDemo();
    const frame = frameOfLine(context.plan, context.tabA.id);
    const hit = hitTestRowBandFrame(context.plan, {
      xPx: frame.xPx + frame.widthPx / 2,
      yPx: frame.yPx + frame.heightPx / 2,
    });
    expect(hit).not.toBeNull();
    expect(hit?.lineId).toBe(context.tabA.id);
  });

  it('мимо рамок (поля документа) и правый край рамки — null', () => {
    const context = buildDemo();
    const frame = frameOfLine(context.plan, context.tabA.id);
    // Поля документа левее рамки (рамка — центральный блок, ТЗ этапа 7 Т1):
    // вертикаль полей выше/ниже рамки — вне.
    expect(
      hitTestRowBandFrame(context.plan, { xPx: 1, yPx: frame.yPx + frame.heightPx / 2 }),
    ).toBeNull();
    // Правый край исключён — та же семантика «лево/верх включительно»,
    // что у зон тапа (№5).
    expect(
      hitTestRowBandFrame(context.plan, {
        xPx: frame.xPx + frame.widthPx,
        yPx: frame.yPx + frame.heightPx / 2,
      }),
    ).toBeNull();
  });

  it('план чтения (rowHandles: false) рамок не несёт — hit-тест всегда null (№40)', () => {
    const context = buildDemo();
    const readPlan = buildNotebookDrawPlan(
      context.notebook,
      layoutNotebook(context.notebook, { widthChars: LAYOUT_WIDTH_CHARS }),
      {
        theme,
        advancePx: ADVANCE_PX,
        widthPx: WIDTH_PX,
        measurer: fakeMeasurer,
        rowHandles: false,
      },
    );
    expect(readPlan.primitives.some((primitive) => primitive.kind === 'rowBandFrame')).toBe(false);
    expect(
      hitTestRowBandFrame(readPlan, { xPx: WIDTH_PX / 2, yPx: readPlan.heightPx / 2 }),
    ).toBeNull();
  });

  it('детерминизм (№14): повторный вызов — тот же результат', () => {
    const context = buildDemo();
    const band = context.notebook.lines.find((entry) => entry.kind === 'text-band');
    if (band === undefined || band.kind !== 'text-band' || band.lines.length === 0) {
      throw new Error('фикстура сломана: в тетради нет полосы текст-строк');
    }
    const textLine = band.lines[0];
    if (textLine === undefined) {
      throw new Error('фикстура сломана: в полосе нет строк');
    }
    const frame = frameOfLine(context.plan, textLine.id);
    const point = {
      xPx: frame.xPx + frame.widthPx / 2,
      yPx: frame.yPx + frame.heightPx / 2,
    };
    expect(hitTestRowBandFrame(context.plan, point)).toEqual(
      hitTestRowBandFrame(context.plan, point),
    );
  });
});

// ─── hitTestRowResizeEdge: ручки рёбер рамок (Т2а S7) ───────────────────────

describe('hitTestRowResizeEdge: полоса захвата ребра (Т2а S7)', () => {
  /** План правки по banded-фикстуре + зоны рёбер. */
  function buildBanded(): {
    plan: NotebookDrawPlan;
    zone: RowResizeEdgeZone;
    frame: RowBandFramePrimitive;
  } {
    const notebook = bandedNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: 50 });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const pair = notebook.lines[2];
    if (pair === undefined || pair.kind !== 'text-band') {
      throw new Error('фикстура сломана: третья строка — не полоса');
    }
    const leftId = pair.lines[0].id;
    const zone = plan.resizeEdgeHandles.find((z) => z.lineId === leftId);
    if (zone === undefined) {
      throw new Error('зона левой пары не найдена');
    }
    const frame = plan.primitives.find(
      (p): p is RowBandFramePrimitive => p.kind === 'rowBandFrame' && p.lineId === leftId,
    );
    if (frame === undefined) {
      throw new Error('рамка левой пары не найдена');
    }
    return { plan, zone, frame };
  }

  it('точка на кромке ребра (центр рамки) — зона с lineId строки и геометрией сегмента', () => {
    const { plan, zone, frame } = buildBanded();
    const point = { xPx: zone.xPx, yPx: frame.yPx + frame.heightPx / 2 };
    expect(hitTestRowResizeEdge(plan, point)).toEqual(zone);
  });

  it('границы полосы захвата: ±half включительно с кромки, за половиной — null', () => {
    const { plan, zone, frame } = buildBanded();
    const half = RESIZE_EDGE_GRAB_WIDTH_PX / 2;
    const yMid = frame.yPx + frame.heightPx / 2;
    const inside = hitTestRowResizeEdge(plan, { xPx: zone.xPx - half, yPx: yMid });
    expect(inside?.lineId).toBe(zone.lineId);
    const outside = hitTestRowResizeEdge(plan, { xPx: zone.xPx - half - 0.5, yPx: yMid });
    expect(outside).toBeNull();
    expect(hitTestRowResizeEdge(plan, { xPx: zone.xPx + half + 0.5, yPx: yMid })).toBeNull();
  });

  it('вертикаль зоны = рамка строки: выше и ниже рамки — null', () => {
    const { plan, zone, frame } = buildBanded();
    expect(hitTestRowResizeEdge(plan, { xPx: zone.xPx, yPx: frame.yPx - 1 })).toBeNull();
    expect(
      hitTestRowResizeEdge(plan, { xPx: zone.xPx, yPx: frame.yPx + frame.heightPx + 1 }),
    ).toBeNull();
    expect(hitTestRowResizeEdge(plan, { xPx: zone.xPx, yPx: frame.yPx })).toEqual(zone);
  });

  it('план без рёбер (чтение, rowHandles: false) — null', () => {
    const notebook = bandedNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: 50 });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      rowHandles: false,
    });
    expect(hitTestRowResizeEdge(plan, { xPx: 250, yPx: 100 })).toBeNull();
  });

  it('детерминирована (№14): повторный вызов — тот же результат', () => {
    const { plan, zone, frame } = buildBanded();
    const point = { xPx: zone.xPx + 1, yPx: frame.yPx + 1 };
    expect(hitTestRowResizeEdge(plan, point)).toEqual(hitTestRowResizeEdge(plan, point));
  });
});
