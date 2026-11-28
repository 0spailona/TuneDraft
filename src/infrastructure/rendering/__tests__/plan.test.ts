// Тесты плана отрисовки (этап 4, №34): детерминированность (повторный вызов —
// идентичный план, №14), цифра лада на пересечении струна×колонка (№20, №2),
// черта — вертикаль через все струны системы (№18), стопка текстов под нижней
// струной с x = x колонки-владельца (№24), перенос текст-строк measurer'ом
// (№6, ADR-0004 п. 4), окно — срез строк ленты (№28) и новая геометрия полей
// (№23, №7): центрирование таб-блока (leftOffset = (widthPx − (отступ+полоса))/2),
// симметрия полей, центрирование текст-строк по измеренной ширине, верхний
// отступ документа в heightPx, clamp сдвига ≥ 0 на узкой ширине.
// Данные: demoNotebookFixture (валидна по построению, №34) + детерминированный
// фейк-measurer (10 px за символ, без платформенных шрифтов). Константы
// геометрии — из systemCapacity фасада движка и темы, не хардкодом.

import type { Notebook } from '../../../domain/tabulature/types';
import {
  layoutNotebook,
  systemCapacity,
  TEXT_ROW_SPACING_CHARS,
} from '../../../domain/layout-engine';
import {
  demoNotebookFixture,
  wideLineNotebookFixture,
} from '../../../domain/layout-engine/fixtures';
import { createIdGenerator } from '../../../domain/tabulature/ids';
import { emptyNotebookFixture } from '../../../domain/tabulature/fixtures';
import { createNotebook, createTextLine, insertLine } from '../../../domain/tabulature/model';
import { hitTestPlan, hitTestRowHandle } from '../hit-test';
import {
  applyDrawWindow,
  buildFullDrawPlan,
  buildNotebookDrawPlan,
  computeDrawWindow,
  dragPreviewSliceOfPlan,
  layoutTargetWidthChars,
  MIN_ROW_HANDLE_WIDTH_PX,
  stripCapacityChars,
  wrapTextLine,
} from '../plan';
import type { DrawPrimitive, SelectionTarget, TextLineMeasurer } from '../plan';
import { MAX_CANVAS_TEXTURE_HEIGHT_PX, canvasTextureHeightWarning } from '../texture-limit';
import { theme } from '../theme';

// ─── Помощники ──────────────────────────────────────────────────────────────

/** Фейк-measurer: пропорциональный шрифт без платформы — 10 px за символ. */
const fakeMeasurer: TextLineMeasurer = {
  measureTextWidthPx: (text) => text.length * 10,
};

const ADVANCE_PX = 10;
const WIDTH_PX = 500;

/** Боковые поля документа (№32, ревизия Т1): 16 px — минимальный отступ блока. */
const SIDE_PADDING_PX = theme.documentSidePaddingPx;
/** Единый паддинг рамки «пунктир → контент» со всех сторон (№32, Т1 №2): 12 px. */
const FRAME_PAD_PX = theme.rowFrame.padPx;
/** Минимальный зазор между рамками соседних строк (Т1 №2): 3 px. */
const FRAME_MIN_GAP_PX = theme.rowFrame.minGapPx;
/** Полвысоты глифа цифры лада — краевой элемент колонки (Т1 №2): 6 px. */
const DIGIT_HALF_PX = theme.rowFrame.digitGlyphHalfPx;
/** Отступ края документа до блока контента: 16 + 12 = 28 px. */
const CONTENT_INSET_PX = SIDE_PADDING_PX + FRAME_PAD_PX;
/** Внутренняя ширина документа (за полями): 500 − 2·28 = 444 px. */
const INNER_WIDTH_PX = WIDTH_PX - 2 * CONTENT_INSET_PX;
/** Левый отступ под ключ (№36): theme.clefMarginChars · advance = 4 · 10 = 40 px. */
const CLEF_MARGIN_PX = theme.clefMarginChars * ADVANCE_PX;
/**
 * Цель расклада — производственная (ревизия Т1): layoutTargetWidthChars от
 * ВНУТРЕННЕЙ ширины = floor(444 / 10) = 44 символа (полоса систем —
 * floor(44 · 0.85) = 37). Мануальная сборка buildDemoPlan и сборка
 * buildFullDrawPlan берут цель из одного хелпера — расхождение исключено.
 */
const LAYOUT_WIDTH_CHARS = layoutTargetWidthChars(WIDTH_PX, ADVANCE_PX, theme);
/** Полоса систем в символах (№20): арифметика движка — floor(44 · 0.85) = 37. */
const STRIP_CHARS = systemCapacity(LAYOUT_WIDTH_CHARS).stripWidthChars;
/**
 * Блок контента таб-систем (№23): «отступ ключа + полоса систем» —
 * 40 + 37 · 10 = 410 px ≤ оси набора (444). Ось первична (ревизия): от блока
 * НЕ зависят ни перенос/центрирование текст-строк (идут по оси =
 * INNER_WIDTH_PX), ни горизонталь рамок (поля документа) — блок только
 * вкладывается в ось центрированием.
 */
const BLOCK_WIDTH_PX = CLEF_MARGIN_PX + STRIP_CHARS * ADVANCE_PX;
/**
 * Единый сдвиг центрирования блока в оси (№23) для стандартного входа — та
 * же арифметика, что в buildNotebookDrawPlan: 28 + (444 − 410) / 2 = 45 px;
 * центр блока = 45 + 410/2 = 250 — центр документа (при производственной
 * ёмкости). Полоса — из systemCapacity фасада движка (не из запуска layout
 * и не хардкодом геометрии).
 */
const LEFT_OFFSET_PX = CONTENT_INSET_PX + Math.max(0, (INNER_WIDTH_PX - BLOCK_WIDTH_PX) / 2);

/** Стандартный вход тестов: demo-тетрадь, layout на 50 символов, план на 500 px. */
function buildDemoPlan(notebook: Notebook = demoNotebookFixture()) {
  const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
  const plan = buildNotebookDrawPlan(notebook, layout, {
    theme,
    advancePx: ADVANCE_PX,
    widthPx: WIDTH_PX,
    measurer: fakeMeasurer,
  });
  return { notebook, layout, plan };
}

/** Примитивы плана по виду, в порядке следования — с сужением типа по kind. */
function byKind<K extends DrawPrimitive['kind']>(
  primitives: readonly DrawPrimitive[],
  kind: K,
): Extract<DrawPrimitive, { kind: K }>[] {
  return primitives.filter(
    (primitive): primitive is Extract<DrawPrimitive, { kind: K }> => primitive.kind === kind,
  );
}

/** Ключ плана плана для сравнения на детерминированность (№14). */
function planKey(primitives: readonly DrawPrimitive[]): string {
  return JSON.stringify(primitives);
}

/** Демо-лента: [текст, таб A, текст, таб B, текст] (см. fixtures.ts). */
const DEMO_ROWS = 5;
/** Полная высота однострочной текст-строки: строки переноса · lineHeight + 2·отступ (№32). */
const TEXT_LINE_HEIGHT_PX = theme.fonts.textLine.lineHeight + 2 * theme.textLinePaddingPx;
/** Верхний отступ документа (№7, №32): theme.documentTopPaddingPx = 32. */
const DOC_TOP_PX = theme.documentTopPaddingPx;

// ─── (a) Построение и детерминированность (№14) ─────────────────────────────

describe('(a) план строится из demoNotebookFixture и детерминирован (№14)', () => {
  it('план строится без ошибок: примитивы есть, высота положительна', () => {
    const { plan } = buildDemoPlan();
    expect(plan.primitives.length).toBeGreaterThan(0);
    expect(plan.heightPx).toBeGreaterThan(0);
    expect(plan.widthPx).toBe(WIDTH_PX);
  });

  it('повторный вызов на тех же входах даёт идентичный план (№14)', () => {
    const notebook = demoNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const options = {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    } as const;
    const first = buildNotebookDrawPlan(notebook, layout, options);
    const second = buildNotebookDrawPlan(notebook, layout, options);
    expect(planKey(second.primitives)).toBe(planKey(first.primitives));
    expect(second.heightPx).toBe(first.heightPx);
    expect(second.widthPx).toBe(first.widthPx);
  });

  it('все виды примитивов присутствуют в demo-плане', () => {
    const { plan } = buildDemoPlan();
    const kinds = new Set(plan.primitives.map((primitive) => primitive.kind));
    expect(kinds).toContain('stringLine');
    expect(kinds).toContain('fretDigit');
    expect(kinds).toContain('barline');
    expect(kinds).toContain('columnText');
    expect(kinds).toContain('clef');
    expect(kinds).toContain('textRow');
    // Метка ручки текст-строки (№36): demo-лента несёт текст-строки —
    // план правки (ручки по умолчанию) содержит и их метки.
    expect(kinds).toContain('textRowHandleLabel');
    // Рамка полосы строки (ТЗ этапа 7, Т1): план правки несёт пунктирные
    // рамки полос — по одной на каждую систему таб-строки и на текст-строку.
    expect(kinds).toContain('rowBandFrame');
  });
});

// ─── (a-2) Полный план одной точкой сборки (4-й тур ревью этапа 6, находка 2) ──

describe('buildFullDrawPlan: сборка layout → план для канвы и жестового двойника экрана', () => {
  it('совпадает с ручной сборкой layoutNotebook + buildNotebookDrawPlan на тех же входах (№14)', () => {
    const notebook = demoNotebookFixture();
    const manual = buildDemoPlan(notebook).plan;
    const composed = buildFullDrawPlan(notebook, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    expect(composed).toEqual(manual);
  });

  it('опциональные входы пробрасываются в строитель: selection строит подсветку, rowHandles: false — план без ручек', () => {
    const notebook = demoNotebookFixture();
    const options = {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    } as const;
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const selection: SelectionTarget = {
      kind: 'cell',
      lineId: tabA.id,
      columnId: tabA.columns[0].id,
      stringIndex: 2,
    };
    const composed = buildFullDrawPlan(notebook, { ...options, selection, rowHandles: false });
    const manual = buildNotebookDrawPlan(
      notebook,
      layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS }),
      { ...options, selection, rowHandles: false },
    );
    expect(composed).toEqual(manual);
    // Эффект проброса виден в самом плане: подсветка построена, ручек нет —
    // те же осознанные отличия планов канвы и экрана, что в потребителях.
    expect(composed.primitives.some((primitive) => primitive.kind.startsWith('selection'))).toBe(
      true,
    );
    expect(composed.rowHandles).toEqual([]);
    // Метки ручек текст-строк (№36) гейтятся вместе с ручками: план чтения
    // не несёт ни ручек, ни меток.
    expect(composed.primitives.some((primitive) => primitive.kind === 'textRowHandleLabel')).toBe(
      false,
    );
  });
});

// ─── Контракт «layout построен по этой модели»: сверка множеств таб-строк ───

describe('расхождение множеств таб-строк модели и layout — throw в обе стороны', () => {
  const demo = demoNotebookFixture();
  const tabIds = demo.lines.flatMap((line) => (line.kind === 'tab' ? [line.id] : []));
  /** Лента demo без второй таб-строки (тексты остаются). */
  const halfNotebook: Notebook = {
    ...demo,
    lines: demo.lines.filter((line) => line.kind !== 'tab' || line.id === tabIds[0]),
  };
  const options = {
    theme,
    advancePx: ADVANCE_PX,
    widthPx: WIDTH_PX,
    measurer: fakeMeasurer,
  } as const;

  it('таб-строка модели без layout — throw, в сообщении обе стороны расхождения', () => {
    const layout = layoutNotebook(halfNotebook, { widthChars: LAYOUT_WIDTH_CHARS });
    expect(() => buildNotebookDrawPlan(demo, layout, options)).toThrow(/в модели нет в layout/);
    expect(() => buildNotebookDrawPlan(demo, layout, options)).toThrow(
      /в layout нет в модели: \[\]/,
    );
  });

  it('таб-строка layout без модели — throw (раньше молча выпадала из плана)', () => {
    const layout = layoutNotebook(demo, { widthChars: LAYOUT_WIDTH_CHARS });
    expect(() => buildNotebookDrawPlan(halfNotebook, layout, options)).toThrow(
      /в layout нет в модели/,
    );
  });
});

// ─── (b) Цифра лада на пересечении струны и колонки (№20, №2) ───────────────

describe('(b) цифра лада — пересечение своей струны и колонки (№20, №2)', () => {
  it('px = (xChars + widthChars/2)·advance + отступ, y = stringY·advance + верх системы', () => {
    const { notebook, layout, plan } = buildDemoPlan();

    // Таб-строка A (вторая строка ленты): колонка 0, нота на струне 3.
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const tabLayoutA = layout.ribbon[1];
    if (tabLayoutA.kind !== 'tab') {
      throw new Error('layout сломан: вторая строка ленты — не таб-раскладка');
    }
    const column0Id = tabA.columns[0].id;
    const system0 = tabLayoutA.systems[0];
    const laidOut = system0.columns.find((column) => column.columnId === column0Id);
    expect(laidOut).toBeDefined();
    if (laidOut === undefined) {
      return;
    }

    // Верх системы 0 таб-строки A: выше — верхний отступ документа (№7) плюс
    // текст-строка (1 строка · lineHeight + отступы); пины задачи: docTop = 32
    // (из темы), вся высота = 32 + 36 + 2·12 = 92.
    expect(DOC_TOP_PX).toBe(32);
    expect(TEXT_LINE_HEIGHT_PX).toBe(theme.fonts.textLine.lineHeight + 2 * theme.textLinePaddingPx);
    // Верх системы — из ПЛАНА: линия первой струны стоит на верхе слота
    // (stringYChars[0] = 0, №2), а сама система сдвинута доращиванием
    // межстрочных зон (ревизия Т1 №2) — базовый пересчёт от DOC_TOP больше
    // не авторитетен.
    const systemTopPx = byKind(plan.primitives, 'stringLine').find(
      (primitive) =>
        primitive.lineId === tabA.id && primitive.systemIndex === 0 && primitive.stringIndex === 0,
    )?.yPx;
    expect(systemTopPx).toBeDefined();
    if (systemTopPx === undefined) {
      return;
    }
    const digit = plan.primitives.find(
      (primitive) =>
        primitive.kind === 'fretDigit' &&
        primitive.lineId === tabA.id &&
        primitive.columnId === column0Id &&
        primitive.stringIndex === 3,
    );
    expect(digit).toBeDefined();
    if (digit === undefined || digit.kind !== 'fretDigit') {
      return;
    }
    // Центр ячейки по x: сдвиг центрирования (№23) + пересечение струна×колонка,
    // линия струны по y; слагаемые пина задачи: сдвиг 45 + отступ ключа 40.
    expect(LEFT_OFFSET_PX + CLEF_MARGIN_PX).toBe(85);
    expect(digit.xPx).toBe(
      LEFT_OFFSET_PX + CLEF_MARGIN_PX + (laidOut.xChars + laidOut.widthChars / 2) * ADVANCE_PX,
    );
    expect(digit.yPx).toBe(systemTopPx + tabLayoutA.stringYChars[3] * ADVANCE_PX);
    // Сам лад из модели: ходы 0-3-5, колонка 0 — лад 0 (открытая, №3).
    expect(digit.fret).toBe(0);
    expect(digit.noteId).toBe(tabA.columns[0].notes[0].id);
  });

  it('у каждой цифры y совпадает с линией её струны той же системы', () => {
    const { plan } = buildDemoPlan();
    const stringLineY = new Map(
      byKind(plan.primitives, 'stringLine').map((primitive) => [
        `${primitive.lineId}:${primitive.systemIndex}:${primitive.stringIndex}`,
        primitive.yPx,
      ]),
    );
    for (const digit of byKind(plan.primitives, 'fretDigit')) {
      if (digit.kind !== 'fretDigit') {
        continue;
      }
      const key = `${digit.lineId}:${digit.systemIndex}:${digit.stringIndex}`;
      const lineY = stringLineY.get(key);
      expect(lineY).toBeDefined();
      // Цифра центрирована на своей струне: y цифры = y линии струны (№20, №2).
      expect(digit.yPx).toBe(lineY);
    }
  });
});

// ─── (c) Черта — вертикаль через все струны (№18) ───────────────────────────

describe('(c) колонка-черта даёт вертикаль через все струны, контентная — нет (№18)', () => {
  it('черта колонки 5 таб-строки A: x — центр колонки, yTop/yBottom — крайние струны', () => {
    const { notebook, layout, plan } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const tabLayoutA = layout.ribbon[1];
    if (tabLayoutA.kind !== 'tab') {
      throw new Error('layout сломан: вторая строка ленты — не таб-раскладка');
    }
    const barlineColumnId = tabA.columns[5].id;
    expect(tabA.columns[5].kind).toBe('barline');

    // Черта в той системе, куда попала колонка 5 (система 0: 24 символа ≤ полосы 42).
    const barlines = byKind(plan.primitives, 'barline').filter(
      (primitive): primitive is Extract<DrawPrimitive, { kind: 'barline' }> =>
        primitive.kind === 'barline' && primitive.columnId === barlineColumnId,
    );
    expect(barlines).toHaveLength(1);
    const barline = barlines[0];
    const system = tabLayoutA.systems.find((entry) =>
      entry.columns.some((column) => column.columnId === barlineColumnId),
    );
    expect(system).toBeDefined();
    if (system === undefined) {
      return;
    }
    const column = system.columns.find((entry) => entry.columnId === barlineColumnId);
    expect(column).toBeDefined();
    if (column === undefined) {
      return;
    }
    // Верх системы 0 — из ПЛАНА (первая струна системы; сдвиг доращивания
    // межстрочных зон уже внутри, ревизия Т1 №2). Базовый пин «32 + 60 = 92»
    // заменён якорем плана.
    const systemTopPx = byKind(plan.primitives, 'stringLine').find(
      (primitive) =>
        primitive.lineId === tabA.id &&
        primitive.systemIndex === system.index &&
        primitive.stringIndex === 0,
    )?.yPx;
    expect(systemTopPx).toBeDefined();
    if (systemTopPx === undefined) {
      return;
    }
    const bottomStringYPx =
      tabLayoutA.stringYChars[tabLayoutA.stringYChars.length - 1] * ADVANCE_PX;
    // x черты: слагаемые сдвига — 20 (центрирование) + 40 (отступ ключа).
    expect(barline.xPx).toBe(
      LEFT_OFFSET_PX + CLEF_MARGIN_PX + (column.xChars + column.widthChars / 2) * ADVANCE_PX,
    );
    expect(barline.yTopPx).toBe(systemTopPx);
    expect(barline.yBottomPx).toBe(systemTopPx + bottomStringYPx);
  });

  it('каждая черта накрывает все струны своей системы; контентные колонок — без вертикалей', () => {
    const { notebook, plan } = buildDemoPlan();
    const barlineColumns = new Set<string>();
    const contentColumns = new Set<string>();
    for (const line of notebook.lines) {
      if (line.kind === 'tab') {
        for (const column of line.columns) {
          (column.kind === 'barline' ? barlineColumns : contentColumns).add(column.id);
        }
      }
    }
    const barlines = byKind(plan.primitives, 'barline');
    // Вертикалей ровно по одной на каждую колонку-черту модели (kind из модели, №18).
    expect(new Set(barlines.map((primitive) => primitive.columnId))).toEqual(barlineColumns);
    expect(barlines.length).toBe(barlineColumns.size);
    // Ни одна контентная колонка не дала вертикаль.
    for (const primitive of barlines) {
      expect(contentColumns.has(primitive.columnId)).toBe(false);
    }
    // Вертикаль накрывает все струны: от первой до последней линии струн системы.
    for (const primitive of barlines) {
      const systemStrings = byKind(plan.primitives, 'stringLine').filter(
        (line) =>
          line.kind === 'stringLine' &&
          line.lineId === primitive.lineId &&
          line.systemIndex === primitive.systemIndex,
      );
      expect(systemStrings.length).toBe(4); // базовый строй v1: 4 струны (№2)
      const ys = systemStrings.map((line) => line.yPx);
      expect(primitive.yTopPx).toBe(Math.min(...ys));
      expect(primitive.yBottomPx).toBe(Math.max(...ys));
    }
  });
});

// ─── (d) Стопка текстов колонок (№24) ───────────────────────────────────────

describe('(d) тексты колонок — стопкой под нижней струной, x = x колонки (№24)', () => {
  it('тексты финального аккорда таб-строки A: x колонки 29, y — строки стопки', () => {
    const { notebook, layout, plan } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const tabLayoutA = layout.ribbon[1];
    if (tabLayoutA.kind !== 'tab') {
      throw new Error('layout сломан: вторая строка ленты — не таб-раскладка');
    }
    const lastColumnId = tabA.columns[29].id;
    const texts = byKind(plan.primitives, 'columnText').filter(
      (primitive): primitive is Extract<DrawPrimitive, { kind: 'columnText' }> =>
        primitive.kind === 'columnText' && primitive.columnId === lastColumnId,
    );
    // Два текста колонки в модели ('E' и 'тоника', №24: до 3 в стопке).
    expect(texts).toHaveLength(2);
    expect(texts.map((primitive) => primitive.text)).toEqual(['E', 'тоника']);

    // Система, куда доехала колонка 29, и её верх: высоты предыдущих систем строки.
    const system = tabLayoutA.systems.find((entry) =>
      entry.columns.some((column) => column.columnId === lastColumnId),
    );
    expect(system).toBeDefined();
    if (system === undefined) {
      return;
    }
    const laidOut = system.columns.find((column) => column.columnId === lastColumnId);
    expect(laidOut).toBeDefined();
    // Верх системы, куда доехала колонка 29, — из ПЛАНА (первая струна этой
    // системы; сдвиг доращивания зон уже внутри, ревизия Т1 №2). Старый
    // базовый проход по высотам систем заменён якорем плана.
    const systemTopPx = byKind(plan.primitives, 'stringLine').find(
      (primitive) =>
        primitive.lineId === tabA.id &&
        primitive.systemIndex === system.index &&
        primitive.stringIndex === 0,
    )?.yPx;
    expect(systemTopPx).toBeDefined();
    if (systemTopPx === undefined) {
      return;
    }
    // x каждого текста = сдвиг центрирования (№23) + левый край его колонки
    // (№24), а не центр и не ширина текста. Слагаемые: 45 + 40 = 85 (пин №23).
    expect(LEFT_OFFSET_PX + CLEF_MARGIN_PX).toBe(85);
    const expectedX = LEFT_OFFSET_PX + CLEF_MARGIN_PX + laidOut!.xChars * ADVANCE_PX;
    // y текстов: строки стопки layout (зазор от нижней струны + по строке на текст, №24).
    const laidOutTexts = system.texts.filter((text) => text.columnId === lastColumnId);
    expect(laidOutTexts).toHaveLength(2);
    texts.forEach((primitive, index) => {
      expect(primitive.xPx).toBe(expectedX);
      expect(primitive.yPx).toBe(systemTopPx + laidOutTexts[index].yChars * ADVANCE_PX);
      // Стопка под нижней струной: ниже линии последней струны системы.
      const bottomStringY = systemTopPx + tabLayoutA.stringYChars[3] * ADVANCE_PX;
      expect(primitive.yPx).toBeGreaterThan(bottomStringY);
    });
    // Стопка: второй текст ниже первого ровно на TEXT_ROW_SPACING_CHARS (№24, №32).
    expect(texts[1].yPx - texts[0].yPx).toBe(TEXT_ROW_SPACING_CHARS * ADVANCE_PX);
  });
});

// ─── (e) Перенос текст-строк measurer'ом (№6, ADR-0004 п. 4) ────────────────

describe('(e) длинный текст текст-строки режется measurer по ширине таб-полосы', () => {
  it('«Разминка по гамме E» (190 px) в полосу 260 px — одна строка (центральный блок)', () => {
    // Центральный блок (ревизия Т1 №2): полосу переноски задаёт ширина
    // таб-полосы. Документ 330: ось 274, цель расклада тем же хелпером, что
    // и экран (layoutTargetWidthChars → 27 символа → полоса 40 + 22·10 =
    // 260 px ≤ оси — блок помещается без зажима). Текст 190 px влезает.
    const notebook = demoNotebookFixture();
    const narrowWidthPx = 330;
    const narrowAxisWidthPx = narrowWidthPx - 2 * CONTENT_INSET_PX;
    expect(narrowAxisWidthPx).toBe(274);
    const narrowLayout = layoutNotebook(notebook, {
      widthChars: layoutTargetWidthChars(narrowWidthPx, ADVANCE_PX, theme),
    });
    const plan = buildNotebookDrawPlan(notebook, narrowLayout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: narrowWidthPx,
      measurer: fakeMeasurer,
    });
    const narrowStripChars = systemCapacity(
      layoutTargetWidthChars(narrowWidthPx, ADVANCE_PX, theme),
    ).stripWidthChars;
    const narrowBandPx = CLEF_MARGIN_PX + narrowStripChars * ADVANCE_PX;
    expect(narrowStripChars).toBe(22);
    expect(narrowBandPx).toBe(260);
    expect(narrowBandPx).toBeLessThanOrEqual(narrowAxisWidthPx); // без зажима
    const rows = byKind(plan.primitives, 'textRow');
    const firstLineRows = rows.filter((primitive) => primitive.lineId === notebook.lines[0].id);
    expect(firstLineRows.map((primitive) => primitive.text)).toEqual(['Разминка по гамме E']);
    // Пины переноса (№6): «Разминка по гамме E» = 19 символов = 190 px —
    // влезает в полосу 260 px целиком.
    expect(fakeMeasurer.measureTextWidthPx('Разминка по гамме E')).toBe(190);
    // Каждая строка переноса укладывается в полосу по measurer (№6).
    for (const primitive of firstLineRows) {
      expect(fakeMeasurer.measureTextWidthPx(primitive.text)).toBeLessThanOrEqual(narrowBandPx);
    }
    // x строки — центр своей измеренной ширины в полосе (№7): блок
    // центрирован (остаток оси 14 / 2 = 7), полоса [35, 295], строка 190 px
    // → x = 35 + (260 − 190)/2 = 105. y — верхний отступ документа + отступ
    // темы (№32, №7).
    const narrowBandLeftPx = CONTENT_INSET_PX + (narrowAxisWidthPx - narrowBandPx) / 2;
    expect(narrowBandLeftPx).toBe(35);
    expect(firstLineRows[0].xPx).toBe(narrowBandLeftPx + (narrowBandPx - 190) / 2);
    expect(firstLineRows[0].xPx).toBe(70);
    expect(firstLineRows[0].yPx).toBe(DOC_TOP_PX + theme.textLinePaddingPx);
  });

  it('перенос по полосе следует за раскладом: уже полоса — больше строк (ревизия Т1 №2)', () => {
    // Полосу переноски задаёт ширина таб-полосы (центральный блок): на одном
    // widthPx 240 ось одна, но полоса зависит от цели расклада. Ручная цель
    // 12 символов → полоса 40 + 10·10 = 140 px — «Разминка по гамме E»
    // (190 px) переносится на 2 строки; цели 18 и 60 символов дают полосы
    // 190/550 px — текст влезает целиком.
    const notebook = demoNotebookFixture();
    const narrowWidthPx = 240;
    const options = {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: narrowWidthPx,
      measurer: fakeMeasurer,
    };
    const planCoherent = buildNotebookDrawPlan(
      notebook,
      layoutNotebook(notebook, {
        widthChars: layoutTargetWidthChars(narrowWidthPx, ADVANCE_PX, theme),
      }),
      options,
    );
    const planWide = buildNotebookDrawPlan(
      notebook,
      layoutNotebook(notebook, { widthChars: 60 }),
      options,
    );
    const planManual = buildNotebookDrawPlan(
      notebook,
      layoutNotebook(notebook, { widthChars: 12 }),
      options,
    );
    const firstLineId = notebook.lines[0].id;
    const rowsOf = (plan: ReturnType<typeof buildNotebookDrawPlan>) =>
      byKind(plan.primitives, 'textRow').filter((row) => row.lineId === firstLineId);
    const rowsCoherent = rowsOf(planCoherent);
    const rowsWide = rowsOf(planWide);
    const rowsManual = rowsOf(planManual);
    // Цель 18 символов → полоса 190 > оси 184 — зажимается осью; цель 60 —
    // тем более. Обе сборки переносят по зажатой полосе 184 px одинаково.
    expect(rowsCoherent.map((row) => row.text)).toEqual(['Разминка по гамме', 'E']);
    expect(rowsWide).toEqual(rowsCoherent);
    for (const row of rowsWide) {
      expect(fakeMeasurer.measureTextWidthPx(row.text)).toBeLessThanOrEqual(184);
    }
    // Перенос реально следует за полосой: ручная цель 12 символов → полоса
    // 40 + 10·10 = 140 px (≤ оси, без зажима) — уже 2 строки, но другие.
    expect(rowsManual.map((row) => row.text)).toEqual(['Разминка по', 'гамме E']);
    for (const row of rowsManual) {
      expect(fakeMeasurer.measureTextWidthPx(row.text)).toBeLessThanOrEqual(140);
    }
    // Расклады реально разные: узкая полоса систем (18 символов против 60)
    // надувает высоту документа — больше систем на таб-строку.
    expect(planCoherent.heightPx).toBeGreaterThan(planWide.heightPx);
  });

  it('вертикальный отступ: первая строка опущена на textLinePaddingPx, высота блока с запасом (№32)', () => {
    const { notebook, plan } = buildDemoPlan();
    const lineHeight = theme.fonts.textLine.lineHeight;
    const padding = theme.textLinePaddingPx;

    // Первая текст-строка демо-ленты (одна строка переноса): глиф опущен на
    // отступ от верха строки ленты, а сама строка ленты — на верхний отступ
    // документа (№7); высота блока = lineHeight + 2·отступ.
    const firstLine = byKind(plan.primitives, 'textRow').find(
      (primitive) => primitive.lineId === notebook.lines[0].id,
    );
    expect(firstLine).toBeDefined();
    expect(firstLine?.yPx).toBe(theme.documentTopPaddingPx + padding);

    // Текст-строка 0 начинается с y=theme.documentTopPaddingPx. Верх
    // таб-строки A (строка ленты 1) — из таблицы границ строк: межстрочная
    // зона доращена до 2·padPx + minGapPx (ревизия Т1 №2), поэтому базовая
    // формула «docTop + lineHeight + 2·отступ» больше не верх системы.
    const tabAStrings = byKind(plan.primitives, 'stringLine').filter(
      (primitive) => primitive.lineId === notebook.lines[1].id && primitive.systemIndex === 0,
    );
    const minTabAY = Math.min(...tabAStrings.map((primitive) => primitive.yPx));
    expect(minTabAY).toBe(plan.rowOffsetsPx[1]);
    expect(minTabAY).toBeGreaterThanOrEqual(DOC_TOP_PX + lineHeight + 2 * padding);
    // Зазор между базлайном текста и линейками таб-строки A положителен.
    expect(minTabAY).toBeGreaterThan(firstLine!.yPx);
  });

  it('высота текст-строки = число строк переноса · lineHeight + 2·отступ (№32)', () => {
    const notebook = demoNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const wide = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    // Узкая полоса: ручная цель 12 символов → полоса 40 + floor(12·0.85)·10 =
    // 140 px — уже оси (184): «Разминка по гамме E» (190 px) и
    // «Проверь звучание» (160 px) переносятся, «Переход на A» (120 px)
    // влезает. Перенос идёт по ширине таб-полосы (центральный блок,
    // ревизия Т1 №2).
    const manualStripChars = systemCapacity(12).stripWidthChars;
    const manualBandPx = CLEF_MARGIN_PX + manualStripChars * ADVANCE_PX;
    expect(manualStripChars).toBe(10);
    expect(manualBandPx).toBe(140);
    const manualLayout = layoutNotebook(notebook, { widthChars: 12 });
    const narrow = buildNotebookDrawPlan(notebook, manualLayout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: 240,
      measurer: fakeMeasurer,
    });
    // Число строк переноса каждой сборки = сумма wrapTextLine по текст-строкам
    // с шириной полосы СВОЕГО расклада — ровно то, что считает план (№14).
    const expectedRows = (stripChars: number): number =>
      notebook.lines.reduce((sum, line) => {
        if (line.kind !== 'text') {
          return sum;
        }
        const bandPx = CLEF_MARGIN_PX + stripChars * ADVANCE_PX;
        return sum + wrapTextLine(line.text, bandPx, fakeMeasurer).length;
      }, 0);
    const narrowTextRows = byKind(narrow.primitives, 'textRow').length;
    const wideTextRows = byKind(wide.primitives, 'textRow').length;
    expect(narrowTextRows).toBe(expectedRows(manualStripChars));
    expect(wideTextRows).toBe(expectedRows(STRIP_CHARS));
    expect(narrowTextRows).toBeGreaterThan(wideTextRows);
    // Полная высота связана с таблицей границ строк (№28): последний офсет =
    // высота документа; узкая сборка (больше систем и доращенных зон) выше.
    expect(narrow.heightPx).toBe(narrow.rowOffsetsPx[narrow.rowOffsetsPx.length - 1]);
    expect(wide.heightPx).toBe(wide.rowOffsetsPx[wide.rowOffsetsPx.length - 1]);
    expect(narrow.heightPx).toBeGreaterThan(wide.heightPx);
    // Слагаемое верхнего отступа пинается: тема 32 входит в высоту один раз
    // (№7), а не в каждую строку ленты.
    expect(DOC_TOP_PX).toBe(theme.documentTopPaddingPx);
  });

  it('переводы строк и табуляции в тексте — обычные пробелы (ADR-0005 п. 5)', () => {
    const notebook = demoNotebookFixture();
    const textLine = notebook.lines[0];
    if (textLine === undefined || textLine.kind !== 'text') {
      throw new Error('фикстура сломана: строка 0 не текст-строка');
    }
    const withBreaks: Notebook = {
      ...notebook,
      lines: notebook.lines.map((line) =>
        line.id === textLine.id && line.kind === 'text'
          ? { ...line, text: 'Разминка\nпо\tгамме\n\nE' }
          : line,
      ),
    };
    const layout = layoutNotebook(withBreaks, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(withBreaks, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    // Разрывы схлопнуты в одинарные пробелы — текст-строка это один текучий
    // абзац (ADR-0005 п. 5); «слова» с \n внутри не уйдут в drawText.
    const rows = byKind(plan.primitives, 'textRow').filter(
      (primitive) => primitive.lineId === textLine.id,
    );
    expect(rows.map((primitive) => primitive.text)).toEqual(['Разминка по гамме E']);
    // Каждый фрагмент свободен от управляющих символов (рисуется как одна строка).
    for (const primitive of rows) {
      expect(primitive.text).not.toMatch(/[\n\r\t]/);
    }
  });
});

// ─── (f) Окно — срез строк ленты (№28) ──────────────────────────────────────

describe('(f) window срезает строки ленты (№28)', () => {
  it('окно [2, 3]: примитивы только строк 2–3, высота документа — полная', () => {
    const { notebook, layout } = buildDemoPlan();
    const full = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const windowed = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      window: { firstRow: 2, lastRow: 3 },
    });

    // В окне — только строки 2 («Переход на A») и 3 (таб B).
    const lineIds = new Set(windowed.primitives.map((primitive) => primitive.lineId));
    expect(lineIds.has(notebook.lines[0].id)).toBe(false);
    expect(lineIds.has(notebook.lines[1].id)).toBe(false);
    expect(lineIds.has(notebook.lines[2].id)).toBe(true);
    expect(lineIds.has(notebook.lines[3].id)).toBe(true);
    expect(lineIds.has(notebook.lines[4].id)).toBe(false);

    // Окно режет примитивы, но не геометрию документа (№28): y абсолютны,
    // высота документа — как у полного плана.
    expect(windowed.heightPx).toBe(full.heightPx);
    const textRows = byKind(windowed.primitives, 'textRow');
    const fullTextRows = byKind(full.primitives, 'textRow');
    const row2Full = fullTextRows.filter((primitive) => primitive.lineId === notebook.lines[2].id);
    expect(textRows).toEqual(row2Full); // те же абсолютные координаты, что в полном плане

    // Высота окна меньше полного плана только за счёт отсутствующих строк.
    expect(full.primitives.length).toBeGreaterThan(windowed.primitives.length);
    expect(DEMO_ROWS).toBe(notebook.lines.length);
  });

  it('окно за пределами ленты обрезается по границам; весь документ — без окна', () => {
    const { notebook, layout, plan } = buildDemoPlan();
    const clamped = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      window: { firstRow: -10, lastRow: 100 },
    });
    expect(clamped.primitives.length).toBe(plan.primitives.length);
    expect(clamped.heightPx).toBe(plan.heightPx);
  });
});

// ─── (g) Ключ в левом отступе каждой системы (№36) ──────────────────────────

describe('(g) ключ — в левом отступе каждой системы (№36)', () => {
  it('по ключу на каждую систему таб-строки: x = сдвиг центрирования, ширина = clefMarginChars · advance', () => {
    const { notebook, layout, plan } = buildDemoPlan();
    const systemCount = layout.ribbon.reduce(
      (sum, entry) => (entry.kind === 'tab' ? sum + entry.systems.length : sum),
      0,
    );
    const clefs = byKind(plan.primitives, 'clef');
    expect(clefs).toHaveLength(systemCount);
    // Слагаемые пина: сдвиг 45 + ширина отступа 40 — правый край ключа ровно
    // на левом крае полосы (45 + 40 = 85).
    expect(LEFT_OFFSET_PX).toBe(45);
    expect(LEFT_OFFSET_PX + CLEF_MARGIN_PX).toBe(85);
    for (const clef of clefs) {
      expect(clef.xPx).toBe(LEFT_OFFSET_PX);
      expect(clef.widthPx).toBe(CLEF_MARGIN_PX);
      expect(clef.heightPx).toBeGreaterThan(0);
      // Ключ левее линий струн своей системы.
      const firstString = byKind(plan.primitives, 'stringLine').find(
        (line) =>
          line.kind === 'stringLine' &&
          line.lineId === clef.lineId &&
          line.systemIndex === clef.systemIndex &&
          line.stringIndex === 0,
      );
      expect(firstString).toBeDefined();
      if (firstString !== undefined && firstString.kind === 'stringLine') {
        expect(clef.xPx + clef.widthPx).toBe(firstString.xPx);
      }
    }
    // Демо-лента не пуста: системы есть и в строке A (5 систем), и в строке B.
    expect(systemCount).toBeGreaterThan(1);
    expect(notebook.lines.length).toBe(DEMO_ROWS);
  });
});

// ─── (h) Центрирование контента по горизонтали документа (№23, №7) ──────────

describe('(h) таб-системы едут единым центрированным блоком, текст-строки — по центру (№23, №7)', () => {
  it('единый сдвиг у ВСЕХ систем всех таб-строк: 28 + (внутренняя ширина − (отступ + полоса))/2 (№23, ревизия Т1)', () => {
    const { notebook, layout, plan } = buildDemoPlan();
    const offset = LEFT_OFFSET_PX;
    // Полоса систем фасада и полоса реального layout совпадают (MEASURE, №20):
    // константа теста — та же арифметика, что поехал в план.
    expect(STRIP_CHARS).toBe(37);
    expect(systemCapacity(LAYOUT_WIDTH_CHARS).stripWidthChars).toBe(
      layout.ribbon.find((entry) => entry.kind === 'tab')?.systems[0]?.widthChars,
    );
    // Пин арифметики из задачи (ревизия Т1): 28 + (444 − (4 + 37) · 10) / 2 =
    // 28 + 17 = 45 px — центрирование во ВНУТРЕННЕЙ ширине, за полями
    // документа documentSidePaddingPx и padPx рамки.
    expect(
      CONTENT_INSET_PX +
        Math.max(0, (INNER_WIDTH_PX - (CLEF_MARGIN_PX + STRIP_CHARS * ADVANCE_PX)) / 2),
    ).toBe(45);
    expect(offset).toBe(45);
    const expectedX = (strip: number) =>
      CONTENT_INSET_PX + Math.max(0, (INNER_WIDTH_PX - (CLEF_MARGIN_PX + strip * ADVANCE_PX)) / 2);
    expect(expectedX(STRIP_CHARS)).toBe(offset);

    // Каждая система: левый край струн = сдвиг + отступ; правый край блока —
    // по центру документа в сумме со сдвигом.
    const strings = byKind(plan.primitives, 'stringLine');
    for (const line of strings) {
      if (line.kind !== 'stringLine') {
        continue;
      }
      expect(line.xPx).toBe(offset + CLEF_MARGIN_PX);
      expect(line.widthPx).toBe(STRIP_CHARS * ADVANCE_PX);
    }
    // Симметрия полей (№23): правый край струн = widthPx − leftOffset, то есть
    // правое поле равно левому ровно (все слагаемые целые — сравнение точное).
    for (const line of strings) {
      if (line.kind !== 'stringLine') {
        continue;
      }
      expect(line.xPx + line.widthPx).toBe(WIDTH_PX - offset);
      expect(WIDTH_PX - (line.xPx + line.widthPx)).toBe(offset);
    }
    // Цифры, черты и тексты колонок сдвинуты тем же сдвигом (без исключений).
    for (const digit of byKind(plan.primitives, 'fretDigit')) {
      if (digit.kind !== 'fretDigit') {
        continue;
      }
      expect(digit.xPx).toBeGreaterThan(offset + CLEF_MARGIN_PX);
    }
    for (const clef of byKind(plan.primitives, 'clef')) {
      if (clef.kind !== 'clef') {
        continue;
      }
      expect(clef.xPx).toBe(offset);
    }
    // Систем несколько и они в разных таб-строках (сдвиг общий, не по строке).
    const lineIds = new Set(strings.map((line) => (line.kind === 'stringLine' ? line.lineId : '')));
    expect(lineIds.size).toBeGreaterThan(1);
    expect(notebook.lines.length).toBe(DEMO_ROWS);
  });

  it('документ уже блока: сдвиг зажат max(0, …) — контент у левого отступа (ревизия Т1)', () => {
    const notebook = demoNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    // Узкая ширина: на 10 px уже блока «отступ + полоса» (4·10 + 37·10 = 410):
    // 410 − 10 = 400; внутренняя ширина = 400 − 2·28 = 344.
    const narrowPx = CLEF_MARGIN_PX + STRIP_CHARS * ADVANCE_PX - 10;
    expect(narrowPx).toBe(400); // 410 − 10
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: narrowPx,
      measurer: fakeMeasurer,
    });
    // Остаток центрирования отрицателен ((344 − 410)/2 = −33 < 0) и зажат
    // max(0, …) в 0: сдвиг = contentInsetPx = 28 — контент у ЛЕВОГО ОТСТУПА,
    // за полями документа и padPx рамки (ревизия Т1), не у самого края.
    const rawLeftover =
      (narrowPx - 2 * CONTENT_INSET_PX - (CLEF_MARGIN_PX + STRIP_CHARS * ADVANCE_PX)) / 2;
    expect(rawLeftover).toBeLessThan(0);
    expect(Math.max(0, rawLeftover)).toBe(0);
    for (const line of byKind(plan.primitives, 'stringLine')) {
      if (line.kind !== 'stringLine') {
        continue;
      }
      expect(line.xPx).toBe(CONTENT_INSET_PX + CLEF_MARGIN_PX); // сдвиг = 28
    }
    for (const clef of byKind(plan.primitives, 'clef')) {
      if (clef.kind !== 'clef') {
        continue;
      }
      expect(clef.xPx).toBe(CONTENT_INSET_PX);
    }
    // Цифры и тексты колонок прижаты к левому отступу без отрицательного
    // сдвига: левее отступа ключа никто не уехал.
    const minDigitX = Math.min(...byKind(plan.primitives, 'fretDigit').map((d) => d.xPx));
    expect(minDigitX).toBeGreaterThanOrEqual(CONTENT_INSET_PX + CLEF_MARGIN_PX);
  });

  it('каждая строка переноса центрирована по своей измеренной ширине (№7)', () => {
    // Документ 240: цель 18 символов → полоса 190 > оси 184 — зажимается
    // осью; перенос и центрирование — по зажатой полосе (численно = оси).
    const notebook = demoNotebookFixture();
    const narrowWidthPx = 240;
    const narrowLayout = layoutNotebook(notebook, {
      widthChars: layoutTargetWidthChars(narrowWidthPx, ADVANCE_PX, theme),
    });
    const plan = buildNotebookDrawPlan(notebook, narrowLayout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: narrowWidthPx,
      measurer: fakeMeasurer,
    });
    const narrowStripChars = systemCapacity(
      layoutTargetWidthChars(narrowWidthPx, ADVANCE_PX, theme),
    ).stripWidthChars;
    const narrowBandPx = Math.min(
      CLEF_MARGIN_PX + narrowStripChars * ADVANCE_PX,
      narrowWidthPx - 2 * CONTENT_INSET_PX,
    );
    expect(narrowStripChars).toBe(15);
    expect(narrowBandPx).toBe(184);
    const narrowBandLeftPx = CONTENT_INSET_PX; // зажатый блок прижат к оси
    const firstLineRows = byKind(plan.primitives, 'textRow').filter(
      (primitive) => primitive.lineId === notebook.lines[0].id,
    );
    // «Разминка по гамме E» = 19 симв. = 190 px > 184 — две строки переноса.
    expect(firstLineRows.length).toBe(2);
    for (const row of firstLineRows) {
      const rowWidth = fakeMeasurer.measureTextWidthPx(row.text);
      // Влезающая в полосу строка — по центру полосы; перепуск (шире полосы,
      // ADR-0004 п. 3) — у левого края блока: max(0, …) страхует узкий блок.
      expect(row.xPx).toBe(narrowBandLeftPx + Math.max(0, (narrowBandPx - rowWidth) / 2));
    }
    expect(firstLineRows[0].xPx).toBe(narrowBandLeftPx + (184 - 170) / 2); // 35
    expect(firstLineRows[1].xPx).toBe(narrowBandLeftPx + 87); // 115
    // На СТАНДАРТНОЙ ширине 500 текст-строка центрируется в полосе (410 px):
    // «Переход на A» = 12 симв. → 45 + (410 − 120)/2 = 190.
    const { plan: widePlan } = buildDemoPlan();
    const wideRow = byKind(widePlan.primitives, 'textRow').find(
      (primitive) => primitive.text === 'Переход на A',
    );
    expect(wideRow).toBeDefined();
    if (wideRow !== undefined) {
      const wideBandWidthPx = CLEF_MARGIN_PX + STRIP_CHARS * ADVANCE_PX;
      const wideBandLeftPx = CONTENT_INSET_PX + (INNER_WIDTH_PX - wideBandWidthPx) / 2;
      expect(fakeMeasurer.measureTextWidthPx('Переход на A')).toBe(120);
      expect(wideRow.xPx).toBe(wideBandLeftPx + (wideBandWidthPx - 120) / 2);
      expect(wideRow.xPx).toBe(190);
      // Полоса симметрична в документе (центрирование №23): её центр = центр
      // документа, поэтому центрирование в полосе — всегда и в документе.
      expect((WIDTH_PX - 120) / 2).toBe(wideBandLeftPx + (wideBandWidthPx - 120) / 2);
    }
  });

  it('heightPx = верхний отступ документа + сумма строк ленты, окно отступ не режет (№7, №28)', () => {
    const { notebook, layout, plan } = buildDemoPlan();
    // Пин задачи: верхний отступ — из темы (32), входит в высоту один раз.
    const topPadding = DOC_TOP_PX;
    expect(topPadding).toBe(32);
    expect(topPadding).toBeGreaterThan(0);

    // Полная высота без окна: отступ входит один раз.
    let rowsSum = 0;
    for (const entry of layout.ribbon) {
      if (entry.kind === 'text') {
        const rows = wrapRowsForTest(entry.text, INNER_WIDTH_PX);
        rowsSum += rows * theme.fonts.textLine.lineHeight + 2 * theme.textLinePaddingPx;
        continue;
      }
      for (const system of entry.systems) {
        const bottom = system.texts.reduce(
          (max, text) => Math.max(max, text.yChars),
          entry.stringYChars[entry.stringYChars.length - 1],
        );
        rowsSum += (bottom + TEXT_ROW_SPACING_CHARS) * ADVANCE_PX;
      }
    }
    expect(plan.heightPx).toBeGreaterThan(topPadding + rowsSum);
    // Инвариант таблицы границ строк (№28): высота = последний офсет — рост
    // межстрочных зон (ревизия Т1 №2) входит в обе величины согласованно.
    expect(plan.heightPx).toBe(plan.rowOffsetsPx[plan.rowOffsetsPx.length - 1]);

    // Окно режет примитивы, но не геометрию: высота с отступом полная (№28).
    const windowed = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      window: { firstRow: 1, lastRow: 1 },
    });
    expect(windowed.heightPx).toBe(plan.heightPx);

    // Первая строка ленты начинается ровно на отступе документа.
    const firstTextRow = byKind(plan.primitives, 'textRow').find(
      (primitive) => primitive.lineId === notebook.lines[0].id,
    );
    expect(firstTextRow?.yPx).toBe(topPadding + theme.textLinePaddingPx);
  });
});

/** Число строк переноса текст-строки фейк-measurer'ом (зеркало plan.wrapTextLine). */
function wrapRowsForTest(text: string, areaWidthPx: number): number {
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) {
    return 1;
  }
  let rows = 1;
  let current = '';
  for (const word of words) {
    const candidate = current.length === 0 ? word : `${current} ${word}`;
    if (fakeMeasurer.measureTextWidthPx(candidate) <= areaWidthPx) {
      current = candidate;
      continue;
    }
    if (current.length > 0) {
      rows += 1;
    }
    current = word;
  }
  return rows;
}

// ─── (i) Выделение и зоны тапа (№40, №35, №5) ───────────────────────────────

describe('(i) выделение и зоны тапа в плане (№40, №35, №5)', () => {
  it('план без выделения идентичен прежнему выводу: примитивы не изменились (сравнение)', () => {
    const notebook = demoNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const options = {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    } as const;
    const without = buildNotebookDrawPlan(notebook, layout, options);
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const selection: SelectionTarget = {
      kind: 'cell',
      lineId: tabA.id,
      columnId: tabA.columns[0].id,
      stringIndex: 2,
    };
    const withSelection = buildNotebookDrawPlan(notebook, layout, { ...options, selection });

    // Примитивы без выделения — ровно прежний вывод: у плана с выделением
    // к прежнему набору ДОБАВЛЯЮТСЯ только примитивы подсветки (kind
    // selection*), контентные примитивы байт-в-байт те же (сравнение JSON).
    const nonSelection = (primitives: readonly DrawPrimitive[]) =>
      primitives.filter((primitive) => !primitive.kind.startsWith('selection'));
    expect(JSON.stringify(nonSelection(withSelection.primitives))).toBe(
      JSON.stringify(nonSelection(without.primitives)),
    );
    // Высота и ширина тоже не изменились.
    expect(withSelection.heightPx).toBe(without.heightPx);
    expect(withSelection.widthPx).toBe(without.widthPx);
    // Зоны тапа — отдельное поле, одинаковое в обоих планах (не зависит
    // от выделения).
    expect(withSelection.hitZones).toEqual(without.hitZones);
    // С выделением появились примитивы подсветки, ровно один.
    const selected = withSelection.primitives.filter((primitive) =>
      primitive.kind.startsWith('selection'),
    );
    expect(selected).toHaveLength(1);
    expect(selected[0]?.kind).toBe('selectionCellFrame');
  });

  it('выделенная ячейка даёт selectionCellFrame в системе своей колонки (№40)', () => {
    const { notebook, layout } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const column = tabA.columns[0];
    const layoutA = layout.ribbon[1];
    if (layoutA.kind !== 'tab') {
      throw new Error('layout сломан: вторая строка ленты — не таб-раскладка');
    }
    const system0 = layoutA.systems[0];
    const laidOut = system0.columns.find((entry) => entry.columnId === column.id);
    expect(laidOut).toBeDefined();
    if (laidOut === undefined) {
      return;
    }
    const selection: SelectionTarget = {
      kind: 'cell',
      lineId: tabA.id,
      columnId: column.id,
      stringIndex: 3,
    };
    const selected = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      selection,
    });
    const frames = selected.primitives.filter(
      (primitive): primitive is Extract<DrawPrimitive, { kind: 'selectionCellFrame' }> =>
        primitive.kind === 'selectionCellFrame',
    );
    // Колонка не рвётся между системами (№18): рамка ровно одна.
    expect(frames).toHaveLength(1);
    const frame = frames[0];
    if (frame === undefined) {
      return;
    }
    expect(frame.lineId).toBe(tabA.id);
    expect(frame.columnId).toBe(column.id);
    expect(frame.stringIndex).toBe(3);
    expect(frame.systemIndex).toBe(0);
    // Границы по колонке из layout (№20) и по струне из stringYChars (№2):
    // слагаемые — сдвиг центрирования (№23) + отступ ключа (№36).
    const stripLeftPx = LEFT_OFFSET_PX + CLEF_MARGIN_PX;
    expect(frame.xPx).toBe(stripLeftPx + laidOut.xChars * ADVANCE_PX);
    expect(frame.widthPx).toBe(laidOut.widthChars * ADVANCE_PX);
    // Верх системы — из ПЛАНА (первая струна; сдвиг доращивания зон внутри,
    // ревизия Т1 №2): базовый пересчёт от DOC_TOP больше не авторитетен.
    const systemTopPx = selected.primitives.find(
      (primitive): primitive is Extract<DrawPrimitive, { kind: 'stringLine' }> =>
        primitive.kind === 'stringLine' &&
        primitive.lineId === tabA.id &&
        primitive.systemIndex === 0 &&
        primitive.stringIndex === 0,
    )?.yPx;
    expect(systemTopPx).toBeDefined();
    const stringYPx = (systemTopPx ?? 0) + layoutA.stringYChars[3] * ADVANCE_PX;
    // Рамка ячейки: по границам зоны ячейки — полоса [max(верх системы, y−advance),
    // y+advance] (№5); у струны 3 (не верхней) верх не зажат.
    expect(frame.yPx).toBe(stringYPx - ADVANCE_PX);
    expect(frame.heightPx).toBe(ADVANCE_PX * 2);
  });

  it('выделенная колонка даёт selectionColumnBand от заголовка до низа полосы (№35, №40)', () => {
    const { notebook, layout } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const column = tabA.columns[1];
    const layoutA = layout.ribbon[1];
    if (layoutA.kind !== 'tab') {
      throw new Error('layout сломан: вторая строка ленты — не таб-раскладка');
    }
    const system0 = layoutA.systems[0];
    const laidOut = system0.columns.find((entry) => entry.columnId === column.id);
    expect(laidOut).toBeDefined();
    if (laidOut === undefined) {
      return;
    }
    const selection: SelectionTarget = {
      kind: 'column',
      lineId: tabA.id,
      columnId: column.id,
    };
    const selected = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      selection,
    });
    const bands = selected.primitives.filter(
      (primitive): primitive is Extract<DrawPrimitive, { kind: 'selectionColumnBand' }> =>
        primitive.kind === 'selectionColumnBand',
    );
    expect(bands).toHaveLength(1);
    const band = bands[0];
    if (band === undefined) {
      return;
    }
    expect(band.lineId).toBe(tabA.id);
    expect(band.columnId).toBe(column.id);
    expect(band.systemIndex).toBe(0);
    const stripLeftPx = LEFT_OFFSET_PX + CLEF_MARGIN_PX;
    expect(band.xPx).toBe(stripLeftPx + laidOut.xChars * ADVANCE_PX);
    // Верх системы — из ПЛАНА (первая струна; сдвиг доращивания зон внутри,
    // ревизия Т1 №2).
    const bandSystemTopPx = selected.primitives.find(
      (primitive): primitive is Extract<DrawPrimitive, { kind: 'stringLine' }> =>
        primitive.kind === 'stringLine' &&
        primitive.lineId === tabA.id &&
        primitive.systemIndex === 0 &&
        primitive.stringIndex === 0,
    )?.yPx;
    expect(bandSystemTopPx).toBeDefined();
    const systemTopPx = bandSystemTopPx ?? 0;
    expect(band.widthPx).toBe(laidOut.widthChars * ADVANCE_PX);
    // Верх полосы — зона заголовка (один advance над первой струной, №35),
    // низ — низ полосы системы (нижняя струна + зазор текстов, №32).
    const bottomStringYChars = layoutA.stringYChars[layoutA.stringYChars.length - 1];
    expect(band.yTopPx).toBe(systemTopPx - ADVANCE_PX);
    expect(band.yBottomPx).toBe(
      systemTopPx + (bottomStringYChars + TEXT_ROW_SPACING_CHARS) * ADVANCE_PX,
    );
  });

  it('полоса выделенной колонки замыкает низ полосы системы со стопкой текстов (№24, №32)', () => {
    const { notebook, layout } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const layoutA = layout.ribbon[1];
    if (layoutA.kind !== 'tab') {
      throw new Error('layout сломан: вторая строка ленты — не таб-раскладка');
    }
    // Система со стопкой текстов — последняя система таб-строки A: в ней
    // колонка финального аккорда с текстами «E»/«тоника» (№24, fixtures.ts).
    const systemWithTexts = layoutA.systems[layoutA.systems.length - 1];
    expect(systemWithTexts.texts.length).toBeGreaterThan(0);
    const chordColumnId = systemWithTexts.texts[0]?.columnId;
    if (chordColumnId === undefined) {
      throw new Error('layout сломан: текст без колонки-владельца');
    }
    const selection: SelectionTarget = {
      kind: 'column',
      lineId: tabA.id,
      columnId: chordColumnId,
    };
    const selected = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      selection,
    });
    const bands = selected.primitives.filter(
      (primitive): primitive is Extract<DrawPrimitive, { kind: 'selectionColumnBand' }> =>
        primitive.kind === 'selectionColumnBand',
    );
    expect(bands).toHaveLength(1);
    const band = bands[0];
    if (band === undefined) {
      return;
    }
    expect(band.systemIndex).toBe(systemWithTexts.index);
    // Верх системы — по линии первой струны самой системы (независимый
    // пересчёт, не суммой высот строк ленты).
    const firstStringLine = byKind(selected.primitives, 'stringLine').find(
      (primitive) =>
        primitive.lineId === tabA.id && primitive.systemIndex === systemWithTexts.index,
    );
    expect(firstStringLine).toBeDefined();
    if (firstStringLine === undefined) {
      return;
    }
    const systemTopPx = firstStringLine.yPx - (layoutA.stringYChars[0] ?? 0) * ADVANCE_PX;
    const bottomStringYChars = layoutA.stringYChars[layoutA.stringYChars.length - 1];
    // Низ полосы системы — до самого низкого текста стопки (№24), зазор
    // замыкает полосу (№32): та же точка, что в высоте полосы (№28), —
    // полоса выделения не обрезает тексты своей системы.
    const contentBottomYChars = systemWithTexts.texts.reduce(
      (max, text) => Math.max(max, text.yChars),
      bottomStringYChars,
    );
    // Стопка реально ниже нижней струны — иначе тест ничего не пинит.
    expect(contentBottomYChars).toBeGreaterThan(bottomStringYChars);
    expect(band.yBottomPx).toBe(
      systemTopPx + (contentBottomYChars + TEXT_ROW_SPACING_CHARS) * ADVANCE_PX,
    );
    // И полоса накрывает тексты своей колонки: низ ниже всех базовых линий.
    const chordTexts = byKind(selected.primitives, 'columnText').filter(
      (primitive) => primitive.lineId === tabA.id && primitive.columnId === chordColumnId,
    );
    expect(chordTexts.length).toBeGreaterThan(0);
    const lowestTextYPx = Math.max(...chordTexts.map((primitive) => primitive.yPx));
    expect(band.yBottomPx).toBeGreaterThan(lowestTextYPx);
  });

  it('примитивы выделения идут после контентных, выделение чужой строки игнорируется', () => {
    const { notebook, layout, plan } = buildDemoPlan();
    // План без выделения: ни одного примитива подсветки.
    expect(plan.primitives.some((primitive) => primitive.kind.startsWith('selection'))).toBe(false);

    // Выделение в другой строке ленты (текст-строка не бывает целью — №35).
    const otherLineId = notebook.lines[0].id;
    const selected = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      selection: { kind: 'cell', lineId: otherLineId, columnId: 'c-1', stringIndex: 0 },
    });
    expect(selected.primitives.some((primitive) => primitive.kind.startsWith('selection'))).toBe(
      false,
    );

    // С выделением: примитивы подсветки — в конце списка примитивов.
    const selection: SelectionTarget = {
      kind: 'cell',
      lineId: notebook.lines[1].id,
      columnId: notebook.lines[1].kind === 'tab' ? notebook.lines[1].columns[0].id : '',
      stringIndex: 1,
    };
    const withSelection = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      selection,
    });
    // С выделением: примитивы подсветки идут ПОСЛЕ контентных примитивов своей
    // системы (рендерер рисует поверх, №40): индекс рамки — после всех
    // контентных видов своего lineId.
    const kinds = withSelection.primitives.map((primitive) => primitive.kind);
    const frameIndex = kinds.indexOf('selectionCellFrame');
    expect(frameIndex).toBeGreaterThan(0);
    // Всё до рамки — контентные примитивы (не подсветка).
    for (let i = 0; i < frameIndex; i += 1) {
      expect(kinds[i]?.startsWith('selection')).toBe(false);
    }
    // Ровно одна рамка: колонка не рвётся между системами (№18).
    expect(kinds.filter((kind) => kind === 'selectionCellFrame')).toHaveLength(1);
  });

  it('зоны тапа: по ячейке на каждое пересечение струна×колонка + по заголовку на колонку', () => {
    const { layout, plan } = buildDemoPlan();
    // Считаем ожидаемое из layout: системы × (колонки × (1 заголовок + 4 ячейки)).
    let expectedZones = 0;
    for (const entry of layout.ribbon) {
      if (entry.kind !== 'tab') {
        continue;
      }
      for (const system of entry.systems) {
        expectedZones += system.columns.length * (1 + entry.stringYChars.length);
      }
    }
    expect(plan.hitZones.length).toBe(expectedZones);
    expect(expectedZones).toBeGreaterThan(0);

    // Зона заголовка ровно одна на колонку системы; ячеек на колонку — по
    // числу струн.
    const headersByColumn = new Map<string, number>();
    const cellsByColumn = new Map<string, number>();
    for (const zone of plan.hitZones) {
      const key = `${zone.target.lineId}:${zone.target.columnId}`;
      if (zone.target.kind === 'column') {
        headersByColumn.set(key, (headersByColumn.get(key) ?? 0) + 1);
      } else {
        cellsByColumn.set(key, (cellsByColumn.get(key) ?? 0) + 1);
      }
    }
    for (const entry of layout.ribbon) {
      if (entry.kind !== 'tab') {
        continue;
      }
      for (const system of entry.systems) {
        for (const column of system.columns) {
          const key = `${entry.lineId}:${column.columnId}`;
          expect(headersByColumn.get(key)).toBe(1);
          expect(cellsByColumn.get(key)).toBe(entry.stringYChars.length);
        }
      }
    }

    // Координаты зон сходятся с примитивами: прямоугольник зоны ячейки
    // накрывает центр цифры лада своей ячейки, зона заголовка — прямо над
    // линией первой струны.
    for (const digit of byKind(plan.primitives, 'fretDigit')) {
      if (digit.kind !== 'fretDigit') {
        continue;
      }
      const zone = plan.hitZones.find(
        (entry) =>
          entry.target.kind === 'cell' &&
          entry.target.lineId === digit.lineId &&
          entry.target.columnId === digit.columnId &&
          entry.target.stringIndex === digit.stringIndex,
      );
      expect(zone).toBeDefined();
      if (zone === undefined || zone.target.kind !== 'cell') {
        continue;
      }
      expect(digit.xPx).toBeGreaterThanOrEqual(zone.rect.xPx);
      expect(digit.xPx).toBeLessThanOrEqual(zone.rect.xPx + zone.rect.widthPx);
      expect(digit.yPx).toBeGreaterThanOrEqual(zone.rect.yPx);
      expect(digit.yPx).toBeLessThanOrEqual(zone.rect.yPx + zone.rect.heightPx);
    }
  });

  it('окно режет зоны тапа вместе с примитивами (№28)', () => {
    const { notebook, layout } = buildDemoPlan();
    const full = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const windowed = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      window: { firstRow: 3, lastRow: 3 },
    });
    // В окне — только зоны строки 3 (таб-строка B).
    const lineIds = new Set(windowed.hitZones.map((zone) => zone.target.lineId));
    expect(lineIds).toEqual(new Set([notebook.lines[3].id]));
    expect(windowed.hitZones.length).toBeGreaterThan(0);
    expect(full.hitZones.length).toBeGreaterThan(windowed.hitZones.length);
  });

  it('детерминированность с выделением и зонами (№14)', () => {
    const notebook = demoNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const selection: SelectionTarget = {
      kind: 'column',
      lineId: tabA.id,
      columnId: tabA.columns[3].id,
    };
    const options = {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      selection,
    } as const;
    const first = buildNotebookDrawPlan(notebook, layout, options);
    const second = buildNotebookDrawPlan(notebook, layout, options);
    expect(JSON.stringify(second.primitives)).toBe(JSON.stringify(first.primitives));
    expect(second.hitZones).toEqual(first.hitZones);
    expect(second.heightPx).toBe(first.heightPx);
  });

  it('диапазон колонок даёт полосу на каждую колонку системы, полосы смыкаются (№36, путь 2)', () => {
    const { notebook, layout } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const layoutA = layout.ribbon[1];
    if (layoutA.kind !== 'tab') {
      throw new Error('layout сломан: вторая строка ленты — не таб-раскладка');
    }
    const system0 = layoutA.systems[0];
    if (system0.columns.length < 2) {
      throw new Error('фикстура сломана: в первой системе меньше двух колонок');
    }
    const head = system0.columns[0];
    const next = system0.columns[1];
    if (head === undefined || next === undefined) {
      throw new Error('фикстура сломана: колонки первой системы не читаются');
    }
    const selection: SelectionTarget = {
      kind: 'column-range',
      lineId: tabA.id,
      columnIds: [head.columnId, next.columnId],
    };
    const selected = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      selection,
    });
    const bands = byKind(selected.primitives, 'selectionColumnBand');
    expect(bands).toHaveLength(2);
    const stripLeftPx = LEFT_OFFSET_PX + CLEF_MARGIN_PX;
    const expectedGeometry = [
      {
        id: head.columnId,
        x: stripLeftPx + head.xChars * ADVANCE_PX,
        width: head.widthChars * ADVANCE_PX,
      },
      {
        id: next.columnId,
        x: stripLeftPx + next.xChars * ADVANCE_PX,
        width: next.widthChars * ADVANCE_PX,
      },
    ];
    expectedGeometry.forEach((entry, index) => {
      const band = bands[index];
      expect(band?.columnId).toBe(entry.id);
      expect(band?.systemIndex).toBe(0);
      expect(band?.xPx).toBe(entry.x);
      expect(band?.widthPx).toBe(entry.width);
    });
    // Полосы смыкаются: колонки мащивают полосу без зазоров — подсветка
    // диапазона читается как сплошная, «как в тексте» (№36).
    const headBand = bands[0];
    const nextBand = bands[1];
    if (headBand === undefined || nextBand === undefined) {
      return;
    }
    expect(headBand.xPx + headBand.widthPx).toBe(nextBand.xPx);
  });

  it('диапазон поперёк переноса даёт полосы в обеих системах, промежуточные не подсвечены (№36, №18)', () => {
    const { notebook, layout } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const layoutA = layout.ribbon[1];
    if (layoutA.kind !== 'tab') {
      throw new Error('layout сломан: вторая строка ленты — не таб-раскладка');
    }
    expect(layoutA.systems.length).toBeGreaterThan(1);
    const firstSystem = layoutA.systems[0];
    const lastSystem = layoutA.systems[layoutA.systems.length - 1];
    const headId = firstSystem.columns[0]?.columnId;
    const tailId = lastSystem.columns[0]?.columnId;
    if (headId === undefined || tailId === undefined) {
      throw new Error('фикстура сломана: крайние колонки систем не читаются');
    }
    // Диапазон «первая колонка первой системы — первая колонка последней»:
    // колонки промежуточных систем в список не входят.
    const selection: SelectionTarget = {
      kind: 'column-range',
      lineId: tabA.id,
      columnIds: [headId, tailId],
    };
    const selected = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      selection,
    });
    const bands = byKind(selected.primitives, 'selectionColumnBand');
    expect(bands).toHaveLength(2);
    expect(new Set(bands.map((band) => band.systemIndex))).toEqual(new Set([0, lastSystem.index]));
    const headBand = bands.find((band) => band.columnId === headId);
    expect(headBand?.systemIndex).toBe(0);
    const tailBand = bands.find((band) => band.columnId === tailId);
    expect(tailBand?.systemIndex).toBe(lastSystem.index);
  });

  it('пустой диапазон и диапазон чужой строки не дают примитивов выделения (№36)', () => {
    const { notebook, layout } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const empty: SelectionTarget = {
      kind: 'column-range',
      lineId: tabA.id,
      columnIds: [],
    };
    const emptyPlan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      selection: empty,
    });
    expect(emptyPlan.primitives.some((primitive) => primitive.kind.startsWith('selection'))).toBe(
      false,
    );
    // Выделение-диапазон к текст-строке не применяется (№36): строка[0]
    // demo-ленты — текст, зон и полос у неё нет.
    const foreign: SelectionTarget = {
      kind: 'column-range',
      lineId: notebook.lines[0].id,
      columnIds: ['несуществующая-колонка'],
    };
    const foreignPlan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      selection: foreign,
    });
    expect(foreignPlan.primitives.some((primitive) => primitive.kind.startsWith('selection'))).toBe(
      false,
    );
  });
});

// ─── Дегенеративные входы (14 ревью ST-5) ──────────────────────────────────

describe('дегенеративные входы (14 ревью ST-5)', () => {
  it('пустая тетрадь: «чистый лист» — высота в верхний отступ, примитивов и зон нет', () => {
    const notebook = emptyNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    expect(plan.heightPx).toBe(theme.documentTopPaddingPx);
    expect(plan.primitives).toEqual([]);
    expect(plan.hitZones).toEqual([]);
  });

  it('текст-строка из одних пробельных символов: одна пустая строка переноса', () => {
    const gen = createIdGenerator();
    const inserted = insertLine(emptyNotebookFixture(), createTextLine('  \n\t', gen), 0);
    if (!inserted.ok) {
      throw new Error('фикстура сломана: вставка whitespace-строки отказала');
    }
    const layout = layoutNotebook(inserted.value, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(inserted.value, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const rows = byKind(plan.primitives, 'textRow');
    expect(rows).toHaveLength(1);
    expect(rows[0].text).toBe('');
  });

  it('инвертированное окно (firstRow > lastRow): пустой срез, высота ленты не тронута', () => {
    const { notebook, layout } = buildDemoPlan();
    const options = {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    } as const;
    const full = buildNotebookDrawPlan(notebook, layout, options);
    const inverted = buildNotebookDrawPlan(notebook, layout, {
      ...options,
      window: { firstRow: 5, lastRow: 2 },
    });
    expect(inverted.primitives).toEqual([]);
    expect(inverted.hitZones).toEqual([]);
    expect(inverted.heightPx).toBe(full.heightPx);
  });
});

// ─── Скролл-окно (№28): полная геометрия, срез готового плана, прокрутка ────

/** Верх примитива по y — единая точка для проверки «примитив в своей строке». */
function primitiveTopYPx(primitive: DrawPrimitive): number {
  switch (primitive.kind) {
    case 'barline':
    case 'selectionColumnBand':
      return primitive.yTopPx;
    default:
      return primitive.yPx;
  }
}

/**
 * Тетрадь из одних коротких текст-строк (одна строка переноса на строку ленты):
 * слот строки — TEXT_LINE_HEIGHT_PX = lineHeight + 2·отступ = 60 px (№32).
 */
function buildTextRowsNotebook(rowCount: number): Notebook {
  const gen = createIdGenerator();
  let nb = createNotebook(`Лента из ${rowCount} строк`, gen);
  for (let index = 0; index < rowCount; index += 1) {
    const inserted = insertLine(nb, createTextLine(`Строка ${index}`, gen), nb.lines.length);
    if (!inserted.ok) {
      throw new Error('фикстура сломана: вставка текст-строки отказала');
    }
    nb = inserted.value;
  }
  return nb;
}

/** Вьюпорт тестов прокрутки: 600 px видимая область, запас — вьюпорт (№28). */
const VIEWPORT_PX = 600;
const MARGIN_PX = 600;

describe('скролл-окно (№28): полная геометрия и таблица строк', () => {
  it('rowOffsetsPx/rowLineIds: границы всех строк [docTop … heightPx], выровнены с lineId', () => {
    const { notebook, plan } = buildDemoPlan();
    expect(plan.rowLineIds).toEqual(notebook.lines.map((line) => line.id));
    expect(plan.rowOffsetsPx).toHaveLength(notebook.lines.length + 1);
    expect(plan.rowOffsetsPx[0]).toBe(theme.documentTopPaddingPx);
    expect(plan.rowOffsetsPx[plan.rowOffsetsPx.length - 1]).toBe(plan.heightPx);
    for (let index = 0; index < plan.rowOffsetsPx.length - 1; index += 1) {
      expect(plan.rowOffsetsPx[index]).toBeLessThan(plan.rowOffsetsPx[index + 1]);
    }

    // Каждый примитив лежит в границах своей строки ленты: [top, bottom).
    // Исключение — рамка (rowBandFrame, ревизия Т1 №2): она ОБНИМАЕТ контент
    // строки снаружи, поэтому её верх может выходить за верх слота не выше
    // digitGlyphHalfPx (глифы цифр выступают над верхом слота) + padPx — в
    // доращенную зону ПЕРЕД строкой (≥ 2·padPx + minGapPx, №24/№32).
    // Низ рамки всегда в слоте: контент + паддинг ≤ хвостовой зазор. Срез
    // окна (№28) фильтрует по lineId — визуальный заход пунктира в чужую
    // пустую зону срезу не мешает.
    plan.primitives.forEach((primitive) => {
      const rowIndex = plan.rowLineIds.indexOf(primitive.lineId);
      const topPx = plan.rowOffsetsPx[rowIndex];
      const bottomPx = plan.rowOffsetsPx[rowIndex + 1];
      const yPx = primitiveTopYPx(primitive);
      if (primitive.kind === 'rowBandFrame') {
        expect(yPx).toBeGreaterThanOrEqual(topPx - DIGIT_HALF_PX - FRAME_PAD_PX);
        expect(yPx).toBeLessThan(bottomPx);
        return;
      }
      expect(yPx).toBeGreaterThanOrEqual(topPx);
      expect(yPx).toBeLessThan(bottomPx);
    });
  });

  it('окно не режет таблицу: rowOffsetsPx/rowLineIds идентичны у полного и срезанного плана', () => {
    const { notebook, layout } = buildDemoPlan();
    const options = {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    } as const;
    const full = buildNotebookDrawPlan(notebook, layout, options);
    const windowed = buildNotebookDrawPlan(notebook, layout, {
      ...options,
      window: { firstRow: 1, lastRow: 1 },
    });
    expect(windowed.rowOffsetsPx).toEqual(full.rowOffsetsPx);
    expect(windowed.rowLineIds).toEqual(full.rowLineIds);
    expect(windowed.heightPx).toBe(full.heightPx);
  });
});

describe('computeDrawWindow: перевод прокрутки в окно (№28)', () => {
  /**
   * План ленты из одних текст-строк. После ревизии Т1 №2 межстрочные зоны
   * доращиваются до 2·padPx + minGapPx (27 px), поэтому фиксированный шаг
   * «60 px на строку» больше не служит пином — ожидаемые окна выводятся из
   * САМОЙ таблицы rowOffsetsPx (той же, что читает computeDrawWindow).
   */
  function buildLongPlan(rowCount: number) {
    const notebook = buildTextRowsNotebook(rowCount);
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    return { notebook, plan };
  }

  /** Окно, ожидаемое из таблицы границ: строки, пересекающие [lo, hi). */
  function expectedWindow(plan: ReturnType<typeof buildNotebookDrawPlan>, lo: number, hi: number) {
    const rows: number[] = [];
    for (let index = 0; index < plan.rowOffsetsPx.length - 1; index += 1) {
      if (plan.rowOffsetsPx[index + 1] > lo && plan.rowOffsetsPx[index] < hi) {
        rows.push(index);
      }
    }
    const firstRow = rows[0];
    const lastRow = rows[rows.length - 1];
    return { firstRow, lastRow };
  }

  it('верхний прокрут: строки вьюпорта плюс запас, кламп слева по началу ленты', () => {
    const { plan } = buildLongPlan(55);
    const top = computeDrawWindow(plan.rowOffsetsPx, {
      scrollYPx: 0,
      viewportHeightPx: VIEWPORT_PX,
      marginPx: MARGIN_PX,
    });
    expect(top).toEqual(expectedWindow(plan, -600, 1200));
    expect(top.firstRow).toBe(0);
  });

  it('прокрут в середину: окно уезжает вместе с прокруткой', () => {
    const { plan } = buildLongPlan(55);
    const middle = computeDrawWindow(plan.rowOffsetsPx, {
      scrollYPx: 1800,
      viewportHeightPx: VIEWPORT_PX,
      marginPx: MARGIN_PX,
    });
    expect(middle).toEqual(expectedWindow(plan, 1200, 3000));
  });

  it('прокрут в конец: кламп справа по концу ленты', () => {
    const { plan } = buildLongPlan(55);
    // Полоса [2700, 4500] — правее конца документа: до последней строки.
    const bottom = computeDrawWindow(plan.rowOffsetsPx, {
      scrollYPx: 3300,
      viewportHeightPx: VIEWPORT_PX,
      marginPx: MARGIN_PX,
    });
    expect(bottom).toEqual(expectedWindow(plan, 2700, 4500));
    expect(bottom.lastRow).toBe(54);
  });

  it('нулевой запас: ровно строки, пересекающие вьюпорт', () => {
    const { plan } = buildLongPlan(55);
    const exact = computeDrawWindow(plan.rowOffsetsPx, {
      scrollYPx: 1200,
      viewportHeightPx: 120,
      marginPx: 0,
    });
    expect(exact).toEqual(expectedWindow(plan, 1200, 1320));
  });

  it('тотальность: пустая лента — инвертированное окно (пустой срез), NaN — полное окно', () => {
    expect(
      computeDrawWindow([], { scrollYPx: 100, viewportHeightPx: VIEWPORT_PX, marginPx: MARGIN_PX }),
    ).toEqual({ firstRow: 0, lastRow: -1 });
    const { plan } = buildLongPlan(55);
    expect(
      computeDrawWindow(plan.rowOffsetsPx, {
        scrollYPx: Number.NaN,
        viewportHeightPx: Number.NaN,
        marginPx: MARGIN_PX,
      }),
    ).toEqual({ firstRow: 0, lastRow: 54 });
  });

  it('пустая лента формы канвы: таблица [pad] — окно {0, −1}, срез пуст (2б ревью)', () => {
    const notebook = emptyNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    // Единственная граница — закрывающая (= heightPx = pad): длина 1 = rowCount + 1.
    expect(plan.rowLineIds).toEqual([]);
    expect(plan.rowOffsetsPx).toEqual([DOC_TOP_PX]);
    expect(plan.heightPx).toBe(DOC_TOP_PX);

    const window = computeDrawWindow(plan.rowOffsetsPx, {
      scrollYPx: 0,
      viewportHeightPx: VIEWPORT_PX,
      marginPx: MARGIN_PX,
    });
    // Ноль строк в таблице (rowCount = длина − 1 = 0) — инвертированное окно,
    // как обещает докстринг computeDrawWindow: синтетический [] пинит тест
    // «тотальность» выше, здесь — та же форма у реального плана канвы.
    expect(window).toEqual({ firstRow: 0, lastRow: -1 });
    // applyDrawWindow сводит инвертированное окно к пустоте; геометрия полная.
    const sliced = applyDrawWindow(plan, window);
    expect(sliced.primitives).toEqual([]);
    expect(sliced.hitZones).toEqual([]);
    expect(sliced.rowHandles).toEqual([]);
    expect(sliced.rowLineIds).toEqual([]);
    expect(sliced.rowOffsetsPx).toEqual(plan.rowOffsetsPx);
    expect(sliced.heightPx).toBe(DOC_TOP_PX);
  });
});

describe('applyDrawWindow: срез готового плана (№28)', () => {
  const demoOptions = {
    theme,
    advancePx: ADVANCE_PX,
    widthPx: WIDTH_PX,
    measurer: fakeMeasurer,
  } as const;

  it('срез готового плана совпадает с срезом при построении — и примитивы, и зоны (№28)', () => {
    const { notebook, layout } = buildDemoPlan();
    const full = buildNotebookDrawPlan(notebook, layout, demoOptions);
    const window = { firstRow: 2, lastRow: 3 } as const;
    const sliced = applyDrawWindow(full, window);
    const direct = buildNotebookDrawPlan(notebook, layout, { ...demoOptions, window });
    expect(JSON.stringify(sliced)).toBe(JSON.stringify(direct));
    // Геометрия не тронута: высота и таблица строк — как у полного плана.
    expect(sliced.heightPx).toBe(full.heightPx);
    expect(sliced.rowOffsetsPx).toEqual(full.rowOffsetsPx);
    expect(sliced.rowLineIds).toEqual(full.rowLineIds);
  });

  it('кламп и инверсия — та же семантика, что у окна при построении', () => {
    const { notebook, plan } = buildDemoPlan();
    // Окно шире ленты — весь документ.
    expect(applyDrawWindow(plan, { firstRow: -10, lastRow: 100 })).toEqual(plan);
    // Инвертированное окно — пустой срез при полной геометрии.
    const empty = applyDrawWindow(plan, { firstRow: 5, lastRow: 2 });
    expect(empty.primitives).toEqual([]);
    expect(empty.hitZones).toEqual([]);
    expect(empty.heightPx).toBe(plan.heightPx);
    expect(empty.rowLineIds).toEqual(notebook.lines.map((line) => line.id));
  });

  it('hit-тест по срезу: цель в окне — та же, что в полном плане; за окном — null (№5, №28)', () => {
    const { notebook, plan } = buildDemoPlan();
    const windowed = applyDrawWindow(plan, { firstRow: 2, lastRow: 3 });

    // Тап в зону строки окна (строка 3 — таб-строка B) — тот же результат.
    const inWindowZone = windowed.hitZones.find(
      (zone) => zone.target.lineId === notebook.lines[3].id,
    );
    if (inWindowZone === undefined) {
      throw new Error('фикстура сломана: в окне нет зон строки 3');
    }
    const insidePoint = {
      xPx: inWindowZone.rect.xPx + 1,
      yPx: inWindowZone.rect.yPx + 1,
    };
    expect(hitTestPlan(windowed, insidePoint)).toEqual(hitTestPlan(plan, insidePoint));
    expect(hitTestPlan(windowed, insidePoint)).not.toBeNull();

    // Тап в строку за окном (строка 1 — таб-строка A) — null: строка не
    // отрисована, тап не выбирает невидимую цель (№28).
    const outZone = plan.hitZones.find((zone) => zone.target.lineId === notebook.lines[1].id);
    if (outZone === undefined) {
      throw new Error('фикстура сломана: у таб-строки A нет зон');
    }
    const outsidePoint = { xPx: outZone.rect.xPx + 1, yPx: outZone.rect.yPx + 1 };
    expect(hitTestPlan(plan, outsidePoint)).not.toBeNull();
    expect(hitTestPlan(windowed, outsidePoint)).toBeNull();
  });

  it('детерминизм: тот же срез на повторном вызове (№14)', () => {
    const { plan } = buildDemoPlan();
    const window = { firstRow: 1, lastRow: 4 } as const;
    const first = applyDrawWindow(plan, window);
    const second = applyDrawWindow(plan, window);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });
});

describe('скролл-окно поверх полного документа: лимит текстуры (№28)', () => {
  /** Вьюпорт тестов: 600 px видимая область. */
  function buildLongPlan(rowCount: number) {
    const notebook = buildTextRowsNotebook(rowCount);
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    return { plan };
  }

  it('фикстура ~55 строк: под лимитом текстуры — без предупреждения, окно верхнего прокрута без blank-out', () => {
    const { plan } = buildLongPlan(55);
    // 55 строк · 60 px + 32 отступ + доращивание межстрочных зон (ревизия
    // Т1 №2) — высота больше базовой суммы, но при плотности 2.0 остаётся
    // под лимитом 8192 физ. px.
    const baseHeightPx = 55 * TEXT_LINE_HEIGHT_PX + theme.documentTopPaddingPx;
    expect(plan.heightPx).toBeGreaterThan(baseHeightPx);
    expect(plan.heightPx).toBe(plan.rowOffsetsPx[plan.rowOffsetsPx.length - 1]);
    expect(plan.heightPx * 2).toBeLessThanOrEqual(MAX_CANVAS_TEXTURE_HEIGHT_PX);
    expect(canvasTextureHeightWarning(plan.heightPx * 2)).toBeNull();

    // Верхний прокрут: в срезе — все строки вьюпорта [0, 600) (blank-out нет).
    const window = computeDrawWindow(plan.rowOffsetsPx, {
      scrollYPx: 0,
      viewportHeightPx: VIEWPORT_PX,
      marginPx: MARGIN_PX,
    });
    const windowed = applyDrawWindow(plan, window);
    expect(windowed.primitives.length).toBeGreaterThan(0);
    expect(windowed.primitives.length).toBeLessThan(plan.primitives.length);
    const visibleLineIds = new Set(windowed.primitives.map((primitive) => primitive.lineId));
    plan.rowLineIds.forEach((lineId, index) => {
      const intersectsViewport =
        plan.rowOffsetsPx[index] < VIEWPORT_PX && plan.rowOffsetsPx[index + 1] > 0;
      if (intersectsViewport) {
        expect(visibleLineIds.has(lineId)).toBe(true);
      }
    });
    expect(visibleLineIds.size).toBeGreaterThan(0);
  });

  it('документ выше лимита: план строится (не падает), предупреждение о лимите — окно режет картинку', () => {
    // 140 строк · 60 px + 32 = 8432 лог. px; при плотности 2.0 — 16864 физ. px
    // — выше лимита 8192: деградация (возможная пустая канва), не падение.
    const { plan } = buildLongPlan(140);
    expect(plan.heightPx * 2).toBeGreaterThan(MAX_CANVAS_TEXTURE_HEIGHT_PX);
    expect(canvasTextureHeightWarning(plan.heightPx * 2)).not.toBeNull();

    // Окно на середине длинного документа: компактный срез вместо всей картинки.
    const window = computeDrawWindow(plan.rowOffsetsPx, {
      scrollYPx: 2400,
      viewportHeightPx: VIEWPORT_PX,
      marginPx: MARGIN_PX,
    });
    const windowed = applyDrawWindow(plan, window);
    expect(windowed.primitives.length).toBeGreaterThan(0);
    expect(windowed.primitives.length).toBeLessThan(plan.primitives.length);
    expect(windowed.heightPx).toBe(plan.heightPx);
    expect(windowed.rowLineIds.length).toBe(140);
  });
});

// ─── Ручки строк (№36): hit-геометрия drag/удаления ─────────────────────────

describe('ручки строк (№36): по зоне на каждую систему таб-строки и на текст-строку', () => {
  it('число зон = системы таб-строк + текст-строки (демо: строка A — 5 систем, зон > строк)', () => {
    const { layout, plan } = buildDemoPlan();
    const expectedZones = layout.ribbon.reduce(
      (sum, entry) => (entry.kind === 'tab' ? sum + entry.systems.length : sum + 1),
      0,
    );
    // Мульти-системность реально покрыта: у широкой строки A — 5 систем
    // (см. (g)), поэтому зон больше, чем строк ленты: drag работает от 𝄢
    // любой системы строки, а не только от ключа первой.
    expect(expectedZones).toBeGreaterThan(plan.rowLineIds.length);
    expect(plan.rowHandles).toHaveLength(expectedZones);
  });

  it('все зоны одной строки несут один lineId: по ручке на каждую систему таб-строки', () => {
    const { layout, plan } = buildDemoPlan();
    for (const entry of layout.ribbon) {
      const zones = plan.rowHandles.filter((handle) => handle.lineId === entry.lineId);
      expect(zones).toHaveLength(entry.kind === 'tab' ? entry.systems.length : 1);
      for (const zone of zones) {
        expect(zone.kind).toBe(entry.kind);
      }
    }
  });

  it('минимум касания: каждая зона не уже 48 лог. px, примитивы отрисовки не меняются', () => {
    const { plan } = buildDemoPlan();
    expect(plan.rowHandles.length).toBeGreaterThan(0);
    for (const handle of plan.rowHandles) {
      // 48 лог. px — минимум эффективной зоны касания ручки (№36; rendering
      // README): при отступе ключа 4 · advance = 40 px зона выдаётся вправо
      // за ключ на 48 − 40 = 8 px.
      expect(handle.rect.widthPx).toBeGreaterThanOrEqual(48);
      // Якорь — жёлоб документа, а не левый край канвы: контент центрирован
      // (№23), и зона прижата к нему, а не к полю.
      expect(handle.rect.xPx).toBe(LEFT_OFFSET_PX);
    }
    // Отрисовка байт-в-байт стабильна: ключ-примитив по-прежнему в точности
    // свой отступ (40 px у жёлоба) — шире его становится только hit-зона.
    const clefs = byKind(plan.primitives, 'clef');
    expect(clefs.length).toBeGreaterThan(0);
    for (const clef of clefs) {
      expect(clef.xPx).toBe(LEFT_OFFSET_PX);
      expect(clef.widthPx).toBe(CLEF_MARGIN_PX);
    }
  });

  it('таб-строка: ручка каждой системы — прямоугольник её ключа 𝄢, растянутый до минимума касания', () => {
    const { notebook, plan } = buildDemoPlan();
    const clefs = byKind(plan.primitives, 'clef');
    expect(clefs.length).toBeGreaterThan(0);
    for (const line of notebook.lines) {
      if (line.kind !== 'tab') {
        continue;
      }
      // Ключи и ручки строки идут в порядке систем (порядок построения ленты).
      const lineClefs = clefs.filter((clef) => clef.lineId === line.id);
      const lineHandles = plan.rowHandles.filter(
        (handle) => handle.lineId === line.id && handle.kind === 'tab',
      );
      expect(lineHandles).toHaveLength(lineClefs.length);
      lineHandles.forEach((handle, index) => {
        const clef = lineClefs[index];
        expect(clef).toBeDefined();
        // Якорь — жёлоб (clef.xPx = leftOffsetPx, №23), y и высота — от ключа;
        // ширина — отступ под ключ, поднятый до MIN_ROW_HANDLE_WIDTH_PX
        // (минимум касания, №36; сам ключ-примитив шире отступа не становится).
        expect(handle.rect).toEqual({
          xPx: clef?.xPx,
          yPx: clef?.yPx,
          widthPx: Math.max(CLEF_MARGIN_PX, MIN_ROW_HANDLE_WIDTH_PX),
          heightPx: clef?.heightPx,
        });
      });
    }
  });

  it('текст-строка: полоса жёлоба на всю высоту строки ленты, ширина до минимума касания', () => {
    const { plan } = buildDemoPlan();
    const textHandles = plan.rowHandles.filter((handle) => handle.kind === 'text');
    expect(textHandles.length).toBeGreaterThan(0);
    const rowIndexByLineId = new Map(
      plan.rowLineIds.map((lineId, index): [string, number] => [lineId, index]),
    );
    for (const handle of textHandles) {
      const index = rowIndexByLineId.get(handle.lineId);
      expect(index).toBeDefined();
      if (index === undefined) {
        return;
      }
      const rowTopPx = plan.rowOffsetsPx[index];
      // Высота полосы = высота СЛОТА строки (строки переноса · lineHeight +
      // 2·отступ, №32): после ревизии Т1 №2 разность соседних офсетов
      // включает ещё и доращенную межстрочную зону — она не принадлежит
      // строке.
      const lineRows = byKind(plan.primitives, 'textRow').filter(
        (primitive) => primitive.lineId === handle.lineId,
      );
      expect(handle.rect).toEqual({
        xPx: LEFT_OFFSET_PX,
        yPx: rowTopPx,
        widthPx: Math.max(CLEF_MARGIN_PX, MIN_ROW_HANDLE_WIDTH_PX),
        heightPx: lineRows.length * theme.fonts.textLine.lineHeight + 2 * theme.textLinePaddingPx,
      });
    }
  });

  it('ручки лежат в границах своих строк (полосы строк не пересекаются, №28)', () => {
    const { plan } = buildDemoPlan();
    const rowIndexByLineId = new Map(
      plan.rowLineIds.map((lineId, index): [string, number] => [lineId, index]),
    );
    plan.rowHandles.forEach((handle) => {
      const index = rowIndexByLineId.get(handle.lineId);
      expect(index).toBeDefined();
      if (index === undefined) {
        return;
      }
      expect(handle.rect.yPx).toBeGreaterThanOrEqual(plan.rowOffsetsPx[index]);
      expect(handle.rect.yPx + handle.rect.heightPx).toBeLessThanOrEqual(
        plan.rowOffsetsPx[index + 1],
      );
    });
  });

  it('зоны разных строк и систем одной строки не пересекаются (сеточная выборка)', () => {
    const { plan } = buildDemoPlan();
    // Сетка внутри каждой зоны (левый/верхний край включительно, правый/нижний
    // — нет, как в contains hit-test'а): каждая точка зоны обязана отвечать
    // зоной ТОЙ ЖЕ строки и того же вида — чужая зона или пустота внутри
    // зоны ручки означали бы пересечение.
    const grid = (size: number): number[] => [0, size / 4, size / 2, (size * 3) / 4];
    for (const handle of plan.rowHandles) {
      for (const dx of grid(handle.rect.widthPx)) {
        for (const dy of grid(handle.rect.heightPx)) {
          const hit = hitTestRowHandle(plan, {
            xPx: handle.rect.xPx + dx,
            yPx: handle.rect.yPx + dy,
          });
          expect(hit?.lineId).toBe(handle.lineId);
          expect(hit?.kind).toBe(handle.kind);
        }
      }
    }
  });

  it('детерминизм: повторный вызов на тех же входах — идентичные ручки (№14)', () => {
    const notebook = demoNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const options = {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    };
    const first = buildNotebookDrawPlan(notebook, layout, options);
    const second = buildNotebookDrawPlan(notebook, layout, options);
    expect(first.rowHandles).toEqual(second.rowHandles);
  });
});

describe('ручки на узкой полосе: одна таб-строка на нескольких системах', () => {
  /** Широкая таб-строка (122 символа) на полосе 42 символа — расползается на системы. */
  function buildWidePlan() {
    const notebook = wideLineNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const entry = layout.ribbon[0];
    if (entry === undefined || entry.kind !== 'tab') {
      throw new Error('layout сломан: ожидали таб-строку в ленте');
    }
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    return { entry, plan };
  }

  it('новая фикстура: таб-строка реально занимает ≥ 2 систем (узкая полоса)', () => {
    const { entry } = buildWidePlan();
    expect(entry.systems.length).toBeGreaterThanOrEqual(2);
  });

  it('зон ровно по числу систем; каждая — прямоугольник ключа своей системы до минимума касания', () => {
    const { entry, plan } = buildWidePlan();
    const clefs = byKind(plan.primitives, 'clef');
    expect(clefs).toHaveLength(entry.systems.length);
    expect(plan.rowHandles).toHaveLength(entry.systems.length);
    plan.rowHandles.forEach((handle, index) => {
      const clef = clefs[index];
      expect(handle.lineId).toBe(entry.lineId);
      expect(handle.kind).toBe('tab');
      expect(clef?.systemIndex).toBe(entry.systems[index]?.index);
      expect(handle.rect).toEqual({
        xPx: clef?.xPx,
        yPx: clef?.yPx,
        widthPx: Math.max(CLEF_MARGIN_PX, MIN_ROW_HANDLE_WIDTH_PX),
        heightPx: clef?.heightPx,
      });
    });
  });

  it('𝄢 второй и третьей систем отвечает ручкой той же строки (drag от любой системы)', () => {
    const { entry, plan } = buildWidePlan();
    expect(entry.systems.length).toBeGreaterThanOrEqual(3);
    const clefs = byKind(plan.primitives, 'clef');
    for (const systemIndex of [1, 2]) {
      const clef = clefs[systemIndex];
      expect(clef?.systemIndex).toBe(systemIndex);
      const point = {
        xPx: (clef?.xPx ?? 0) + (clef?.widthPx ?? 0) / 2,
        yPx: (clef?.yPx ?? 0) + (clef?.heightPx ?? 0) / 2,
      };
      const hit = hitTestRowHandle(plan, point);
      expect(hit?.lineId).toBe(entry.lineId);
      expect(hit?.kind).toBe('tab');
    }
  });
});

describe('ручки строк и окно (№28/№36): срез окна режет ручки как примитивы', () => {
  it('окно оставляет ручки только строк окна (все системы строки), геометрию не трогает', () => {
    const { plan } = buildDemoPlan();
    const windowed = applyDrawWindow(plan, { firstRow: 1, lastRow: 3 });
    const visibleLineIds = new Set(plan.rowLineIds.slice(1, 4));
    // Ручки строк окна — ровно все зоны этих строк: мульти-системная строка A
    // попадает в окно всеми зонами (по одной на систему), соседние строки —
    // ни одной.
    expect(windowed.rowHandles).toEqual(
      plan.rowHandles.filter((handle) => visibleLineIds.has(handle.lineId)),
    );
    const row1Zones = windowed.rowHandles.filter((handle) => handle.lineId === plan.rowLineIds[1]);
    expect(row1Zones.length).toBeGreaterThan(1); // строка A — 5 систем, все в окне
    expect(windowed.rowOffsetsPx).toEqual(plan.rowOffsetsPx);
    expect(windowed.rowLineIds).toEqual(plan.rowLineIds);
    expect(windowed.heightPx).toBe(plan.heightPx);
  });

  it('инвертированное окно — пустой срез ручек', () => {
    const { plan } = buildDemoPlan();
    const sliced = applyDrawWindow(plan, { firstRow: 2, lastRow: 1 });
    expect(sliced.rowHandles).toEqual([]);
  });

  it('ручка строки за окном не отвечает (как зоны тапа, №28)', () => {
    const { plan } = buildDemoPlan();
    const windowed = applyDrawWindow(plan, { firstRow: 2, lastRow: 4 });
    const handle0 = plan.rowHandles[0];
    const point = {
      xPx: handle0.rect.xPx + handle0.rect.widthPx / 2,
      yPx: handle0.rect.yPx + handle0.rect.heightPx / 2,
    };
    expect(hitTestRowHandle(plan, point)?.lineId).toBe(handle0.lineId);
    expect(hitTestRowHandle(windowed, point)).toBeNull();
  });
});

describe('ручки строк и режим ввода (№40): план чтения — без ручек', () => {
  /** План чтения: тот же вход, что buildDemoPlan, но rowHandles: false. */
  function buildReadingPlan() {
    const notebook = demoNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    return buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      rowHandles: false,
    });
  }

  it('rowHandles: false — ручек нет: пустой список, hitTestRowHandle отвечает null', () => {
    const readingPlan = buildReadingPlan();
    expect(readingPlan.rowHandles).toEqual([]);
    // Точка, отвечающая ручкой в плане правки, в плане чтения — пустота:
    // без drag-жестов (№40) ручкам нечего активировать.
    const { plan } = buildDemoPlan();
    const handle = plan.rowHandles[0];
    const point = {
      xPx: handle.rect.xPx + handle.rect.widthPx / 2,
      yPx: handle.rect.yPx + handle.rect.heightPx / 2,
    };
    expect(hitTestRowHandle(plan, point)).not.toBeNull();
    expect(hitTestRowHandle(readingPlan, point)).toBeNull();
    // Метки ручек текст-строк (№36) гейтятся вместе с ручками: в чтении
    // их тоже нет — микро-аффорданс ручки в чтении не обозначает ничего.
    expect(byKind(readingPlan.primitives, 'textRowHandleLabel')).toHaveLength(0);
  });

  it('чтение меняет ручки и метки: прочие примитивы, зоны тапов и таблицы строк идентичны', () => {
    const { plan } = buildDemoPlan();
    const readingPlan = buildReadingPlan();
    // В правке к контентным примитивам добавлены правочные аффордансы:
    // метки ручек текст-строк (№36) и пунктирные рамки полос строк
    // (rowBandFrame, ТЗ этапа 7 Т1) — без них планы совпадают байт-в-байт.
    const editContentPrimitives = plan.primitives.filter(
      (primitive) => primitive.kind !== 'textRowHandleLabel' && primitive.kind !== 'rowBandFrame',
    );
    // Правка действительно несёт метки и рамки (фильтры ниже не пустые).
    expect(byKind(plan.primitives, 'textRowHandleLabel').length).toBeGreaterThan(0);
    expect(byKind(plan.primitives, 'rowBandFrame').length).toBeGreaterThan(0);
    expect(readingPlan.primitives).toEqual(editContentPrimitives);
    expect(readingPlan.hitZones).toEqual(plan.hitZones);
    expect(readingPlan.rowOffsetsPx).toEqual(plan.rowOffsetsPx);
    expect(readingPlan.rowLineIds).toEqual(plan.rowLineIds);
    expect(readingPlan.heightPx).toBe(plan.heightPx);
    // Ключ 𝄢 — часть нотации таб-строки (№24): в чтении остаётся примитивом.
    expect(byKind(readingPlan.primitives, 'clef')).toHaveLength(
      byKind(plan.primitives, 'clef').length,
    );
  });
});

describe('метка ручки текст-строки (№36): постоянный микро-аффорданс в правке', () => {
  it('план правки — по метке на каждую текст-строку; план чтения — ни одной', () => {
    const notebook = demoNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const options = {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    } as const;
    const editPlan = buildNotebookDrawPlan(notebook, layout, options);
    const readingPlan = buildNotebookDrawPlan(notebook, layout, {
      ...options,
      rowHandles: false,
    });
    const textRowCount = notebook.lines.filter((line) => line.kind === 'text').length;
    expect(textRowCount).toBeGreaterThan(0);
    const labels = byKind(editPlan.primitives, 'textRowHandleLabel');
    expect(labels).toHaveLength(textRowCount);
    // Ровно одна метка на каждую текст-строку: lineId меток — множество
    // текст-строк модели, без дублей (метка — на строку ленты, не на строку
    // переноса).
    const textLineIds = new Set(
      notebook.lines.filter((line) => line.kind === 'text').map((line) => line.id),
    );
    expect(new Set(labels.map((label) => label.lineId))).toEqual(textLineIds);
    expect(byKind(readingPlan.primitives, 'textRowHandleLabel')).toHaveLength(0);
  });

  it('метка — жёлоб у сдвига центрирования, толщина textLineHandle, высота — вся строка (как у ручки-зоны)', () => {
    const { plan } = buildDemoPlan();
    const labels = byKind(plan.primitives, 'textRowHandleLabel');
    const textHandleZones = plan.rowHandles.filter((handle) => handle.kind === 'text');
    expect(labels).toHaveLength(textHandleZones.length);
    for (const label of labels) {
      expect(label.xPx).toBe(LEFT_OFFSET_PX);
      expect(label.yPx).toBeGreaterThan(0);
      expect(label.widthPx).toBe(theme.lineThickness.textLineHandle);
      expect(label.heightPx).toBeGreaterThan(0);
    }
    // Метка и ручка-зона одной текст-строки — одна вертикаль жёлоба:
    // x и y совпадают, высота метки = высоте зоны (= высоте строки ленты).
    for (const zone of textHandleZones) {
      const label = labels.find((candidate) => candidate.lineId === zone.lineId);
      if (label === undefined) {
        throw new Error(`у текст-строки ${zone.lineId} нет метки ручки`);
      }
      expect(label.xPx).toBe(zone.rect.xPx);
      expect(label.yPx).toBe(zone.rect.yPx);
      expect(label.heightPx).toBe(zone.rect.heightPx);
    }
  });

  it('метка — чисто визуальная: ни одна HitZone и ни одна ручка не совпадают с ней (№36)', () => {
    const { plan } = buildDemoPlan();
    const labels = byKind(plan.primitives, 'textRowHandleLabel');
    expect(labels.length).toBeGreaterThan(0);
    // Совпадение «lineId:x:толщина» означало бы, что метка сама стала
    // hit-геометрией: ручка шире метки (минимум касания 48 px), зоны тапа
    // строятся только от колонок (№5, №35) — совпадений нет ни с чем.
    const labelKeys = new Set(
      labels.map((label) => `${label.lineId}:${label.xPx}:${label.widthPx}`),
    );
    for (const zone of plan.hitZones) {
      expect(labelKeys.has(`${zone.target.lineId}:${zone.rect.xPx}:${zone.rect.widthPx}`)).toBe(
        false,
      );
    }
    for (const handle of plan.rowHandles) {
      expect(labelKeys.has(`${handle.lineId}:${handle.rect.xPx}:${handle.rect.widthPx}`)).toBe(
        false,
      );
    }
    // И наоборот: hit-тест ручки в точке метки отвечает той же ручкой —
    // метка ничего не перехватывает, жестовая геометрия не изменилась.
    const firstTextHandle = plan.rowHandles.find((handle) => handle.kind === 'text');
    if (firstTextHandle === undefined) {
      throw new Error('демо-план сломан: нет ручки текст-строки');
    }
    const labelPoint = {
      xPx: firstTextHandle.rect.xPx + theme.lineThickness.textLineHandle / 2,
      yPx: firstTextHandle.rect.yPx + firstTextHandle.rect.heightPx / 2,
    };
    expect(hitTestRowHandle(plan, labelPoint)?.lineId).toBe(firstTextHandle.lineId);
  });

  it('превью захваченной строки: dragPreviewSliceOfPlan режет строку без меток, геометрия полная (№36, №28)', () => {
    const { plan } = buildDemoPlan();
    const labelsBefore = byKind(plan.primitives, 'textRowHandleLabel');
    // Строка 0 демо-ленты — текст-строка: в правке у неё есть и контент, и метка.
    const rowSlice = dragPreviewSliceOfPlan(plan, 0);
    // Меток в срезе нет: поверх превью рисуется полноширинная полоска экрана,
    // тонкая метка в картинке была бы дублем (№36).
    expect(byKind(rowSlice.primitives, 'textRowHandleLabel')).toHaveLength(0);
    // Остальной срез — ровно applyDrawWindow окна в одну строку (№28) без меток.
    const windowed = applyDrawWindow(plan, { firstRow: 0, lastRow: 0 });
    expect(windowed.primitives.some((primitive) => primitive.kind === 'textRowHandleLabel')).toBe(
      true,
    );
    expect(rowSlice).toEqual({
      ...windowed,
      primitives: windowed.primitives.filter(
        (primitive) => primitive.kind !== 'textRowHandleLabel',
      ),
    });
    // Геометрия документа не режется (№28) — высота превью и таблицы полные.
    expect(rowSlice.heightPx).toBe(plan.heightPx);
    expect(rowSlice.rowOffsetsPx).toEqual(plan.rowOffsetsPx);
    expect(rowSlice.rowLineIds).toEqual(plan.rowLineIds);
    // Исходный план не мутирован (№14): метки остались на месте.
    expect(byKind(plan.primitives, 'textRowHandleLabel')).toEqual(labelsBefore);
  });
});

// ─── Рамки полос строк (rowBandFrame, ТЗ этапа 7 Т1; ревью Д1–Д4, А8) ──────

describe('рамки полос строк (rowBandFrame, ТЗ этапа 7 Т1)', () => {
  const editOptions = {
    theme,
    advancePx: ADVANCE_PX,
    widthPx: WIDTH_PX,
    measurer: fakeMeasurer,
  } as const;

  it('рамка на каждую систему/текст-строку: рамки = центральный блок, паддинг padPx со всех сторон, зазор ≥ minGap (Т1 №2)', () => {
    const { notebook, layout, plan } = buildDemoPlan();
    const frames = byKind(plan.primitives, 'rowBandFrame');
    const pad = theme.rowFrame.padPx;
    const minGap = theme.rowFrame.minGapPx;
    const digitHalf = theme.rowFrame.digitGlyphHalfPx;
    // Центральный блок (ревизия Т1 №2): горизонталь рамок = полоса ± padPx —
    // xPx = 45 − 12 = 33, ширина = 410 + 24 = 434; не зависит ни от контента,
    // ни от числа систем. Зазор «пунктир → полоса» = padPx ровно.
    const frameXPx = LEFT_OFFSET_PX - pad;
    const frameWidthPx = BLOCK_WIDTH_PX + 2 * pad;
    expect(frameXPx).toBe(33);
    expect(frameWidthPx).toBe(434);
    const stringLines = byKind(plan.primitives, 'stringLine');

    // Число: по одной рамке на каждую систему каждой таб-строки и по одной
    // на каждую текст-строку (демо-лента: текст, таб A, текст, таб B, текст).
    const textRowCount = notebook.lines.filter((line) => line.kind === 'text').length;
    const tabEntries = layout.ribbon.flatMap((entry) => (entry.kind === 'tab' ? [entry] : []));
    const expectedFrameCount =
      tabEntries.reduce((sum, entry) => sum + entry.systems.length, 0) + textRowCount;
    expect(expectedFrameCount).toBeGreaterThan(tabEntries.length); // рамки реально есть
    expect(frames).toHaveLength(expectedFrameCount);

    // Вертикаль пересчитана НЕЗАВИСИМО от плана — тем же алгоритмом, что и
    // первый проход: (1) базовые слоты и КРАЕВЫЕ ЭЛЕМЕНТЫ КОЛОНКИ (верх =
    // верх глифа цифры на верхней струне, низ = низ глифа нижней цифры либо
    // стопка текстов + кегль; у текст-строки — блок переноса); (2)
    // доращивание межстрочных зон до 2·padPx + minGapPx (строки раздвигаются,
    // документ растёт); (3) паддинги: интерьер min(pad, (зона − minGap)/2),
    // края min(pad, зона/2). Единицы идут в порядке ленты; рамки в примитивах
    // — в том же порядке — сравнение по индексу.
    const colTextTailPx = theme.fonts.columnText.fontSize;
    const lineHeight = theme.fonts.textLine.lineHeight;
    const units: { lineId: string; top: number; bottom: number }[] = [];
    let unitCursorPx = DOC_TOP_PX;
    for (const entry of layout.ribbon) {
      if (entry.kind === 'tab') {
        const bottomStringYChars = entry.stringYChars[entry.stringYChars.length - 1];
        let acc = 0;
        entry.systems.forEach((system) => {
          const top = unitCursorPx + acc;
          const stringsBottom = top + bottomStringYChars * ADVANCE_PX;
          const stackBottom = system.texts.reduce(
            (max, text) => Math.max(max, top + text.yChars * ADVANCE_PX + colTextTailPx),
            0,
          );
          units.push({
            lineId: entry.lineId,
            top: top - digitHalf,
            bottom: Math.max(stringsBottom + digitHalf, stackBottom),
          });
          const stripBottomChars = system.texts.reduce(
            (max, text) => Math.max(max, text.yChars),
            bottomStringYChars,
          );
          acc += (stripBottomChars + TEXT_ROW_SPACING_CHARS) * ADVANCE_PX;
        });
        unitCursorPx += acc;
      } else {
        const rows = wrapTextLine(entry.text, BLOCK_WIDTH_PX, fakeMeasurer);
        const top = unitCursorPx + theme.textLinePaddingPx;
        units.push({ lineId: entry.lineId, top, bottom: top + rows.length * lineHeight });
        unitCursorPx += rows.length * lineHeight + 2 * theme.textLinePaddingPx;
      }
    }
    // (2) Доращивание зон: дефицит до 2·padPx + minGapPx накапливается вниз;
    // нижняя краевая зона документа — до 2·padPx.
    const targetZonePx = 2 * pad + minGap;
    const shifts: number[] = [];
    let shiftAcc = 0;
    units.forEach((unit, index) => {
      if (index > 0) {
        shiftAcc += Math.max(0, targetZonePx - (unit.top - units[index - 1].bottom));
      }
      shifts.push(shiftAcc);
    });
    const lastUnit = units[units.length - 1];
    const baseBottomZonePx = unitCursorPx - lastUnit.bottom;
    const docHeightPx = unitCursorPx + shiftAcc + Math.max(0, 2 * pad - baseBottomZonePx);
    // По одной рамке на каждую единицу: система таб-строки или текст-строка.
    expect(units).toHaveLength(frames.length);
    units.forEach((unit, index) => {
      const frame = frames[index];
      expect(frame).toBeDefined();
      if (frame === undefined) {
        return;
      }
      expect(frame.lineId).toBe(unit.lineId);
      const top = unit.top + shifts[index];
      const bottom = unit.bottom + shifts[index];
      const zoneAbove = index === 0 ? top : top - (units[index - 1].bottom + shifts[index - 1]);
      const zoneBelow =
        index === units.length - 1
          ? docHeightPx - bottom
          : units[index + 1].top + shifts[index + 1] - bottom;
      const padTop =
        index === 0
          ? Math.min(pad, zoneAbove / 2)
          : Math.min(pad, Math.max((zoneAbove - minGap) / 2, 0));
      const padBottom =
        index === units.length - 1
          ? Math.min(pad, zoneBelow / 2)
          : Math.min(pad, Math.max((zoneBelow - minGap) / 2, 0));
      // Горизонталь — центральный блок, одинаковая у всех рамок документа.
      expect(frame.xPx).toBe(frameXPx);
      expect(frame.widthPx).toBe(frameWidthPx);
      // Вертикаль: пунктир СНАРУЖИ краевых элементов контента.
      expect(frame.yPx).toBe(top - padTop);
      expect(frame.heightPx).toBe(bottom - top + padTop + padBottom);
      // Паддинг рамки — ровно padPx со всех сторон (зоны доращены планом).
      expect(padTop).toBe(pad);
      expect(padBottom).toBe(pad);
      // Контент гарантированно внутри рамки.
      expect(frame.yPx).toBeLessThanOrEqual(top);
      expect(frame.yPx + frame.heightPx).toBeGreaterThanOrEqual(bottom);
      // Зазор между рамками соседних единиц ≥ minGapPx (стыков нет).
      if (index > 0) {
        const prevFrameBottom = units[index - 1].bottom + shifts[index - 1] + pad;
        expect(top - padTop - prevFrameBottom).toBeGreaterThanOrEqual(minGap);
      }
    });

    // Единая горизонталь всех рамок документа (ТЗ этапа 7 Т1): и рамки
    // таб-систем, и рамки текст-строк несут одинаковые xPx и widthPx.
    expect(new Set(frames.map((frame) => frame.xPx))).toEqual(new Set([frameXPx]));
    expect(new Set(frames.map((frame) => frame.widthPx))).toEqual(new Set([frameWidthPx]));
    // Связка с полосой (центральный блок): зазор «пунктир → полоса» = padPx
    // ровно, слева (до ключа) и справа (от конца струн).
    const airPx = pad;
    expect(airPx).toBe(12);
    const clefs = byKind(plan.primitives, 'clef');
    expect(clefs.length).toBeGreaterThan(0);
    for (const clef of clefs) {
      if (clef.kind !== 'clef') {
        continue;
      }
      expect(clef.xPx - frameXPx).toBe(airPx);
    }
    for (const line of stringLines) {
      if (line.kind !== 'stringLine') {
        continue;
      }
      expect(frameXPx + frameWidthPx - (line.xPx + line.widthPx)).toBe(airPx);
    }

    // Рамка кладётся ПЕРЕД контентом своей строки (№14): порядок списка —
    // порядок отрисовки потребителя, пунктир ложится под систему/текст.
    const firstLineId = notebook.lines[0].id;
    const frameIndex = plan.primitives.findIndex(
      (primitive) => primitive.kind === 'rowBandFrame' && primitive.lineId === firstLineId,
    );
    const firstContentIndex = plan.primitives.findIndex(
      (primitive) => primitive.kind === 'textRow' && primitive.lineId === firstLineId,
    );
    expect(frameIndex).toBeGreaterThanOrEqual(0);
    expect(frameIndex).toBeLessThan(firstContentIndex);
  });

  it('текст-only тетрадь: рамка — ось набора [contentInset, widthPx − contentInset] (Т1 №2)', () => {
    // Блока таб-систем нет — центральный блок не определён, и рамки стоят на
    // границах оси набора (contentInset..widthPx − contentInset = [28, 472]):
    // «строки вмещаются в центральный блок по ширине» выполняется и без
    // таб-строки.
    const gen = createIdGenerator();
    const inserted = insertLine(emptyNotebookFixture(), createTextLine('Разминка', gen), 0);
    if (!inserted.ok) {
      throw new Error('фикстура сломана: вставка текст-строки отказала');
    }
    const pad = theme.rowFrame.padPx;
    const layout = layoutNotebook(inserted.value, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(inserted.value, layout, editOptions);
    const frames = byKind(plan.primitives, 'rowBandFrame');
    expect(frames).toHaveLength(1);
    expect(frames[0].xPx).toBe(CONTENT_INSET_PX);
    expect(frames[0].widthPx).toBe(INNER_WIDTH_PX);
    // Вертикаль: рамка обнимает блок переноса; краевые стороны — min(pad,
    // зона/2): зона сверху до края документа (контент на 44) даёт padTop 12;
    // нижняя зона документа доращена до 2·pad (12 → 24) → padBottom 12.
    // Рамка [32..92].
    const contentTop = DOC_TOP_PX + theme.textLinePaddingPx;
    const contentBottom = contentTop + theme.fonts.textLine.lineHeight;
    const baseDocHeight = DOC_TOP_PX + TEXT_LINE_HEIGHT_PX;
    const docHeight = baseDocHeight + Math.max(0, 2 * pad - (baseDocHeight - contentBottom));
    const padTop = Math.min(pad, contentTop / 2);
    const padBottom = Math.min(pad, (docHeight - contentBottom) / 2);
    expect(padTop).toBe(pad);
    expect(padBottom).toBe(pad);
    expect(frames[0].yPx).toBe(contentTop - padTop);
    expect(frames[0].heightPx).toBe(contentBottom - contentTop + padTop + padBottom);
  });

  it('ревизия по скриншоту: струна, ключ и стопка текстов — ВНУТРИ своей рамки (прежняя формула клала пунктир ПОД струну)', () => {
    const { plan } = buildDemoPlan();
    const frames = byKind(plan.primitives, 'rowBandFrame');
    expect(frames.length).toBeGreaterThan(0);
    const colTextTailPx = theme.fonts.columnText.fontSize;
    for (const primitive of plan.primitives) {
      if (
        primitive.kind !== 'stringLine' &&
        primitive.kind !== 'clef' &&
        primitive.kind !== 'columnText'
      ) {
        continue;
      }
      const bottomPx =
        primitive.kind === 'stringLine'
          ? primitive.yPx
          : primitive.kind === 'clef'
            ? primitive.yPx + primitive.heightPx
            : primitive.yPx + colTextTailPx;
      const covered = frames.some(
        (frame) =>
          frame.lineId === primitive.lineId &&
          frame.xPx <= primitive.xPx &&
          primitive.xPx <= frame.xPx + frame.widthPx &&
          frame.yPx <= primitive.yPx &&
          bottomPx <= frame.yPx + frame.heightPx,
      );
      expect(covered).toBe(true);
    }
  });

  it('рамки документа не пересекаются и стоят с зазором ≥ minGapPx (ревизия Т1 №2)', () => {
    const { plan } = buildDemoPlan();
    const sorted = [...byKind(plan.primitives, 'rowBandFrame')].sort((a, b) => a.yPx - b.yPx);
    expect(sorted.length).toBeGreaterThan(1);
    for (let i = 1; i < sorted.length; i += 1) {
      const prev = sorted[i - 1];
      const next = sorted[i];
      if (prev === undefined || next === undefined) {
        throw new Error('сортировка рамок сломана');
      }
      expect(next.yPx).toBeGreaterThanOrEqual(prev.yPx + prev.heightPx + FRAME_MIN_GAP_PX);
    }
  });

  it('чтение (rowHandles: false): рамок нет — гейт тот же, что у ручек и меток (№40, ревью А2)', () => {
    const { notebook, layout } = buildDemoPlan();
    const readPlan = buildNotebookDrawPlan(notebook, layout, { ...editOptions, rowHandles: false });
    expect(byKind(readPlan.primitives, 'rowBandFrame')).toHaveLength(0);
    // Контраст на тех же входах: рамки в плане отличает именно гейт правки.
    const editPlan = buildNotebookDrawPlan(notebook, layout, editOptions);
    expect(byKind(editPlan.primitives, 'rowBandFrame').length).toBeGreaterThan(0);
  });

  it('детерминизм (№14, ревью А3): повторная сборка даёт идентичные рамки', () => {
    const { notebook, layout } = buildDemoPlan();
    const first = buildNotebookDrawPlan(notebook, layout, editOptions);
    const second = buildNotebookDrawPlan(notebook, layout, editOptions);
    expect(byKind(second.primitives, 'rowBandFrame')).toEqual(
      byKind(first.primitives, 'rowBandFrame'),
    );
  });

  it('окно (applyDrawWindow) режет рамки по lineId (№28)', () => {
    const { notebook, layout, plan } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const layoutA = layout.ribbon[1];
    if (layoutA.kind !== 'tab') {
      throw new Error('layout сломан: вторая строка ленты — не таб-раскладка');
    }
    const allFrames = byKind(plan.primitives, 'rowBandFrame');
    expect(allFrames.length).toBeGreaterThan(layoutA.systems.length);

    // Окно в одну таб-строку: рамки всех её систем на месте, чужих нет.
    const tabOnly = applyDrawWindow(plan, { firstRow: 1, lastRow: 1 });
    const tabFrames = byKind(tabOnly.primitives, 'rowBandFrame');
    expect(tabFrames).toHaveLength(layoutA.systems.length);
    expect(tabFrames.every((frame) => frame.lineId === tabA.id)).toBe(true);

    // Окно шире: рамки строк окна сохранены 1:1, рамки строк за окном выпали.
    const windowed = applyDrawWindow(plan, { firstRow: 2, lastRow: 4 });
    const visibleIds = new Set(plan.rowLineIds.slice(2, 5));
    expect(windowed.primitives.length).toBeGreaterThan(0);
    const windowedFrames = byKind(windowed.primitives, 'rowBandFrame');
    expect(windowedFrames).toEqual(allFrames.filter((frame) => visibleIds.has(frame.lineId)));
    expect(windowedFrames.length).toBeGreaterThan(0);
    expect(windowedFrames.length).toBeLessThan(allFrames.length);

    // Инвертированное окно — пустой срез: рамок нет.
    const inverted = applyDrawWindow(plan, { firstRow: 3, lastRow: 2 });
    expect(byKind(inverted.primitives, 'rowBandFrame')).toHaveLength(0);
  });

  it('превью захвата сохраняет рамку захваченной строки (решение автора, ТЗ 7 Т1)', () => {
    const { notebook, layout, plan } = buildDemoPlan();

    // Захват текст-строки 0: в срезе ровно её рамка, геометрия как в плане
    // (метка ручки в превью режется, рамка полосы — нет).
    const textSlice = dragPreviewSliceOfPlan(plan, 0);
    const textFrames = byKind(textSlice.primitives, 'rowBandFrame');
    expect(textFrames).toHaveLength(1);
    expect(textFrames[0].lineId).toBe(plan.rowLineIds[0]);
    const fullTextFrame = byKind(plan.primitives, 'rowBandFrame').find(
      (frame) => frame.lineId === plan.rowLineIds[0],
    );
    expect(fullTextFrame).toBeDefined();
    expect(textFrames[0]).toEqual(fullTextFrame);

    // Захват таб-строки A: рамка каждой её системы остаётся в превью.
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const layoutA = layout.ribbon[1];
    if (layoutA.kind !== 'tab') {
      throw new Error('layout сломан: вторая строка ленты — не таб-раскладка');
    }
    const tabSlice = dragPreviewSliceOfPlan(plan, 1);
    const tabFrames = byKind(tabSlice.primitives, 'rowBandFrame');
    expect(tabFrames).toHaveLength(layoutA.systems.length);
    expect(tabFrames.every((frame) => frame.lineId === tabA.id)).toBe(true);
  });

  it('пустая тетрадь (ревью А8): рамок нет, высота — верхний отступ документа', () => {
    const notebook = emptyNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(notebook, layout, editOptions);
    expect(byKind(plan.primitives, 'rowBandFrame')).toHaveLength(0);
    expect(plan.heightPx).toBe(DOC_TOP_PX);
  });

  it('рамка последней системы смыкается в точке замыкания полосы — как низ selectionColumnBand (ревью А8, №24)', () => {
    const { notebook, layout } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const layoutA = layout.ribbon[1];
    if (layoutA.kind !== 'tab') {
      throw new Error('layout сломан: вторая строка ленты — не таб-раскладка');
    }
    // Последняя система таб-строки A несёт стопку текстов: полоса опущена
    // текстами (№24) — смыкание нетривиально, без текстов тест ничего не пинит.
    const lastSystem = layoutA.systems[layoutA.systems.length - 1];
    expect(lastSystem.texts.length).toBeGreaterThan(0);
    const chordColumnId = lastSystem.texts[0].columnId;
    const selected = buildNotebookDrawPlan(notebook, layout, {
      ...editOptions,
      selection: { kind: 'column', lineId: tabA.id, columnId: chordColumnId },
    });
    const bands = byKind(selected.primitives, 'selectionColumnBand');
    expect(bands).toHaveLength(1);
    const band = bands[0];
    if (band === undefined) {
      return;
    }
    expect(band.systemIndex).toBe(lastSystem.index);
    const framesA = byKind(selected.primitives, 'rowBandFrame').filter(
      (frame) => frame.lineId === tabA.id,
    );
    // Самая нижняя рамка таб-строки — рамка последней системы (порядок систем
    // сверху вниз; максимум yPx пинит выбор последней, не первой).
    const lastFrame = framesA[framesA.length - 1];
    expect(lastFrame.yPx).toBe(Math.max(...framesA.map((frame) => frame.yPx)));
    // Ревизия Т1 №2 (рамка обнимает краевые элементы колонки снаружи с
    // паддингом padPx): низ рамки последней системы = низ стопки текстов +
    // padPx — НИЖЕ стопки (контент внутри рамки) и ниже точки замыкания
    // полосы, куда приходит и низ полосы выделенной колонки (№40, №35):
    // паддинг 12 px больше хвостового зазора текстов, рамка перешагивает
    // замыкание — это документированное поведение новой модели (внизу у
    // рамки — доращенная краевая зона, а не слот полосы).
    const frameBottomPx = lastFrame.yPx + lastFrame.heightPx;
    expect(frameBottomPx).toBeGreaterThan(band.yBottomPx - TEXT_ROW_SPACING_CHARS * ADVANCE_PX);
    expect(frameBottomPx).toBeGreaterThanOrEqual(band.yBottomPx);
  });
});

// ─── Центральный блок и цель расклада (ревизия Т1 №2 по скриншотам) ────────

describe('центральный блок: рамки = полоса ± padPx, цель — единая точка (ревизия Т1 №2)', () => {
  it('рамки в пределах полей документа: [documentSidePaddingPx, widthPx − documentSidePaddingPx]', () => {
    const { plan } = buildDemoPlan();
    const side = theme.documentSidePaddingPx; // 16
    const frames = byKind(plan.primitives, 'rowBandFrame');
    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) {
      expect(frame.xPx).toBeGreaterThanOrEqual(side);
      expect(frame.xPx + frame.widthPx).toBeLessThanOrEqual(WIDTH_PX - side);
    }
    // Зазор «пунктир → полоса» = padPx ровно (рамка привязана к полосе, а не
    // к полям: остаток центрирования блока в оси сокращается).
    const clef = byKind(plan.primitives, 'clef')[0];
    if (clef === undefined) {
      throw new Error('фикстура сломана: в плане нет ключа');
    }
    const frame = frames.find((candidate) => candidate.lineId === clef.lineId);
    if (frame === undefined) {
      throw new Error('фикстура сломана: рамка строки ключа не найдена');
    }
    expect(clef.xPx - frame.xPx).toBe(FRAME_PAD_PX);
  });

  it('вырожденная цель (блок шире оси): полоса зажимается осью — рамки [inset − pad, width − inset + pad]', () => {
    const { notebook, plan: productionPlan } = buildDemoPlan();
    // Ручной layout шире производственной ёмкости: цель 60 → полоса
    // «ключ + струны» = 40 + floor(60 · 0.85) · 10 = 550 px — шире оси 444.
    // Полоса зажимается осью (min с innerWidthPx): рамки = зажатый блок
    // ± padPx = [contentInset − padPx, widthPx − contentInset + padPx] =
    // [16, 484] — в пределах документа, перенос и контент не вылезают.
    const layout = layoutNotebook(notebook, { widthChars: 60 });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const frames = byKind(plan.primitives, 'rowBandFrame');
    expect(frames.length).toBeGreaterThan(0);
    for (const frame of frames) {
      expect(frame.xPx).toBe(CONTENT_INSET_PX - FRAME_PAD_PX);
      expect(frame.xPx + frame.widthPx).toBe(WIDTH_PX - CONTENT_INSET_PX + FRAME_PAD_PX);
    }
    // Горизонталь рамок ЗАВИСИТ от расклада (блок = полоса ± padPx): у
    // вырожденного плана полоса зажата осью — рамки шире производственных
    // ([16, 484] против [33, 467]).
    const productionFrames = byKind(productionPlan.primitives, 'rowBandFrame');
    const horizontalOf = (list: readonly { xPx: number; widthPx: number }[]) =>
      new Set(list.map((frame) => `${frame.xPx}×${frame.widthPx}`));
    expect(horizontalOf(frames)).not.toEqual(horizontalOf(productionFrames));
    // Контент прижат к левому краю оси: ключ на contentInsetPx (28).
    const clef = byKind(plan.primitives, 'clef')[0];
    if (clef === undefined) {
      throw new Error('фикстура сломана: в плане нет ключа');
    }
    expect(clef.xPx).toBe(CONTENT_INSET_PX);
  });

  it('layoutTargetWidthChars: цель от ВНУТРЕННЕЙ ширины (поля документа + padPx рамки вычтены)', () => {
    const inner = WIDTH_PX - 2 * (theme.documentSidePaddingPx + theme.rowFrame.padPx);
    expect(inner).toBe(444);
    expect(layoutTargetWidthChars(WIDTH_PX, ADVANCE_PX, theme)).toBe(
      stripCapacityChars(inner, ADVANCE_PX),
    );
    expect(layoutTargetWidthChars(WIDTH_PX, ADVANCE_PX, theme)).toBe(44);
  });

  it('производственная ёмкость влезает во внутреннюю ширину: телефон 360 px, advance 9.6', () => {
    const advance = 9.6;
    const target = layoutTargetWidthChars(360, advance, theme);
    expect(target).toBe(31); // floor((360 − 56) / 9.6)
    const bandPx =
      theme.clefMarginChars * advance + systemCapacity(target).stripWidthChars * advance;
    expect(bandPx).toBeLessThanOrEqual(
      360 - 2 * (theme.documentSidePaddingPx + theme.rowFrame.padPx),
    );
  });
});
