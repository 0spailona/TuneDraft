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

import type { EntityId, Notebook, TabLine } from '../../../domain/tabulature/types';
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
import { bandedNotebookFixture, emptyNotebookFixture } from '../../../domain/tabulature/fixtures';
import {
  createNotebook,
  createTabLine,
  createTextBand,
  createTextLine,
  deleteLines,
  insertLine,
  resizeTextLine,
} from '../../../domain/tabulature/model';
import type { ModelResult } from '../../../domain/tabulature/types';
import { hitTestPlan, hitTestRowFrameZone } from '../hit-test';
import {
  applyDrawWindow,
  buildFullDrawPlan,
  buildNotebookDrawPlan,
  computeDrawWindow,
  dragPreviewSliceOfPlan,
  hideLineOfPlan,
  layoutTargetWidthChars,
  midiToNoteName,
  stripCapacityChars,
  wrapTextLine,
} from '../plan';
import type {
  DrawPrimitive,
  NotebookDrawPlan,
  RowBandFramePrimitive,
  SelectionTarget,
  TextLineMeasurer,
} from '../plan';
import { MAX_CANVAS_TEXTURE_HEIGHT_PX, canvasTextureHeightWarning } from '../texture-limit';
import { theme } from '../theme';

// ─── Помощники ──────────────────────────────────────────────────────────────

/** Фейк-measurer: пропорциональный шрифт без платформы — 10 px за символ. */
const fakeMeasurer: TextLineMeasurer = {
  measureTextWidthPx: (text) => text.length * 10,
};

/** Распаковка ok-результата (отказ = падение теста). */
function must<T>(result: ModelResult<T>): T {
  if (!result.ok) {
    throw new Error(`ожидали ok: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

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
/**
 * Левый резерв полосы (№2, правка «равные паддинги»): зазор метки строя +
 * ширина самой широкой метки. В тестовых входах метки по 1 знаку (EADG),
 * advance меток не задан — fallback на advance цифр: 6 + 1·10 = 16 px
 * (та же формула, что в buildNotebookDrawPlan).
 */
const TUNING_MARGIN_PX = theme.tuningLabelGapPx + ADVANCE_PX;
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
 * Блок контента таб-систем (№23): «резерв меток строя + полоса систем» —
 * 16 + 37 · 10 = 386 px ≤ оси набора (444). Ось первична (ревизия): от блока
 * НЕ зависят ни перенос/центрирование текст-строк (идут по оси =
 * INNER_WIDTH_PX), ни горизонталь рамок (поля документа) — блок только
 * вкладывается в ось центрированием.
 */
const BLOCK_WIDTH_PX = TUNING_MARGIN_PX + STRIP_CHARS * ADVANCE_PX;
/**
 * Единый сдвиг центрирования блока в оси (№23) для стандартного входа — та
 * же арифметика, что в buildNotebookDrawPlan: 28 + (444 − 386) / 2 = 57 px;
 * центр блока = 57 + 386/2 = 250 — центр документа (при производственной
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

/**
 * id текст-строки демо-ленты по индексу строки ленты (Т2а S4): строки ленты
 * хранятся полосами, план несёт id членов полос (адаптация чтения — движок
 * разворачивает полосу в записи её строк).
 */
function demoTextRowId(notebook: Notebook, lineIndex: number): string {
  const line = notebook.lines[lineIndex];
  if (line === undefined || line.kind !== 'text-band' || line.lines[0] === undefined) {
    throw new Error('тест сломан: строка ленты не полоса с одной строкой');
  }
  return line.lines[0].id;
}

/**
 * id строк ПЛАНА по ленте (Т2а: полоса = одна ячейка ряда): план идёт по
 * записям layout — по одной строке плана на строку модели, у полосы это id
 * ПОЛОСЫ (члены доступны по rowMemberIds и рамкам).
 */
function planRowIds(notebook: Notebook): string[] {
  return notebook.lines.map((line) => line.id);
}

/**
 * Пересечение рамки полосы с границами её ячейки rowOffsetsPx — метрика
 * «полоса = рамка» (ТЗ этапа 7 §10 п.4 «стык не по чужой рамке»). Единая
 * точка истины: красный тест-метрика и последующие проверки после решения
 * Т2 считают выступы ЭТОЙ функцией — расхождение формул между тестами
 * исключено. Семантика — отчёт превью (design-preview/t2-zones, §6 ТЗ):
 * рамка «пересекает», когда её вертикаль строго выходит за границы своей
 * полосы [rowOffsetsPx[i], rowOffsetsPx[i+1]]; касание границы (выступ в
 * пределах допуска) пересечением не считается.
 */
/** Допуск px в метрике — сотая пикселя, как в проверках отчёта превью §6. */
const BAND_CROSSING_EPSILON_PX = 0.01;

/** Рамка, вышедшая за границы своей полосы, с координатами для отчёта. */
interface BandFrameCrossing {
  /** Рамка, пересекающая границу своей ячейки. */
  readonly frame: RowBandFramePrimitive;
  /** Индекс полосы рамки в ленте (строка rowLineIds). */
  readonly bandIndex: number;
  /** Границы ячейки полосы в px документа ([rowOffsetsPx[i], rowOffsetsPx[i+1]]). */
  readonly bandTopPx: number;
  readonly bandBottomPx: number;
  /** Выступ рамки за границу полосы, px (> 0 — есть пересечение). */
  readonly overTopPx: number;
  readonly overBottomPx: number;
}

/** Рамки плана, чья вертикаль выходит за границы своей ячейки (§10 п.4). */
function bandFrameCrossings(plan: NotebookDrawPlan): BandFrameCrossing[] {
  const crossings: BandFrameCrossing[] = [];
  for (const primitive of plan.primitives) {
    if (primitive.kind !== 'rowBandFrame') {
      continue;
    }
    let bandIndex = plan.rowLineIds.indexOf(primitive.lineId);
    if (bandIndex === -1) {
      // Рамка члена полосы (Т2а): её ряд — полоса, резолв по rowMemberIds.
      bandIndex = plan.rowMemberIds.findIndex((members) => members.includes(primitive.lineId));
    }
    if (bandIndex === -1) {
      throw new Error(`метрика «полоса = рамка» сломана: у рамки нет полосы ${primitive.lineId}`);
    }
    // Низ последней ячейки = высота документа (№28) — как slotOf в превью §6.
    const bandTopPx = plan.rowOffsetsPx[bandIndex];
    const bandBottomPx =
      bandIndex + 1 < plan.rowOffsetsPx.length ? plan.rowOffsetsPx[bandIndex + 1] : plan.heightPx;
    // Выступы клампятся допуском: касание границы — не пересечение.
    const overTopRawPx = bandTopPx - primitive.yPx;
    const overBottomRawPx = primitive.yPx + primitive.heightPx - bandBottomPx;
    const overTopPx = overTopRawPx > BAND_CROSSING_EPSILON_PX ? overTopRawPx : 0;
    const overBottomPx = overBottomRawPx > BAND_CROSSING_EPSILON_PX ? overBottomRawPx : 0;
    if (overTopPx > 0 || overBottomPx > 0) {
      crossings.push({
        frame: primitive,
        bandIndex,
        bandTopPx,
        bandBottomPx,
        overTopPx,
        overBottomPx,
      });
    }
  }
  return crossings;
}

/**
 * Отчёт метрики в формате превью §6 («N из M рамок пересекают границу
 * полос») — с числом пересечений и координатами стыка и рамки, чтобы числа
 * в тесте, превью и ТЗ были сравнимы между собой. Единый формат сообщений
 * всех тестов метрики: «0 из N: пересечений нет» — инвариант §10 п.4.
 */
function describeBandFrameCrossings(plan: NotebookDrawPlan): string {
  const crossings = bandFrameCrossings(plan);
  const total = plan.primitives.filter((primitive) => primitive.kind === 'rowBandFrame').length;
  if (crossings.length === 0) {
    return `0 из ${total}: пересечений нет`;
  }
  const parts = crossings.map((crossing) => {
    const overs: string[] = [];
    if (crossing.overTopPx > 0) {
      overs.push(
        `вверх на ${crossing.overTopPx.toFixed(1)}px (стык y=${crossing.bandTopPx.toFixed(1)} внутри пунктира)`,
      );
    }
    if (crossing.overBottomPx > 0) {
      overs.push(
        `вниз на ${crossing.overBottomPx.toFixed(1)}px (стык y=${crossing.bandBottomPx.toFixed(1)} внутри пунктира)`,
      );
    }
    const frameTopPx = crossing.frame.yPx.toFixed(1);
    const frameBottomPx = (crossing.frame.yPx + crossing.frame.heightPx).toFixed(1);
    return (
      `рамка полосы ${crossing.bandIndex} y=[${frameTopPx}..${frameBottomPx}] ` +
      `выходит за полосу y=[${crossing.bandTopPx.toFixed(1)}..${crossing.bandBottomPx.toFixed(1)}]: ` +
      overs.join(', ')
    );
  });
  return `${crossings.length} из ${total}: ${parts.join('; ')}`;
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
    expect(kinds).toContain('textRow');
    // Рамка полосы строки (ТЗ этапа 7, Т1): план правки несёт пунктирные
    // рамки полос — по одной на каждую систему таб-строки и на текст-строку.
    expect(kinds).toContain('rowBandFrame');
  });
});

// ─── (a-3) Метки строя у струн (№2) ──────────────────────────────────────────

describe('(a-3) метки строя: имя ноты каждой струны слева от полосы (№2)', () => {
  it('по метке на каждую линию струны; имена дефолтного строя — E, A, D, G', () => {
    const { plan } = buildDemoPlan();
    const labels = byKind(plan.primitives, 'tuningLabel');
    const stringLines = byKind(plan.primitives, 'stringLine');
    expect(labels).toHaveLength(stringLines.length);
    expect(new Set(labels.map((label) => label.text))).toEqual(new Set(['E', 'A', 'D', 'G']));
  });

  it('метка лежит на линии своей струны, правый край у начала полосы минус зазор темы', () => {
    const { plan } = buildDemoPlan();
    const anchors = new Map(
      byKind(plan.primitives, 'stringLine').map((line) => [
        `${line.lineId}#${line.systemIndex}#${line.stringIndex}`,
        { yPx: line.yPx, leftPx: line.xPx },
      ]),
    );
    const labels = byKind(plan.primitives, 'tuningLabel');
    expect(labels.length).toBeGreaterThan(0);
    for (const label of labels) {
      const anchor = anchors.get(`${label.lineId}#${label.systemIndex}#${label.stringIndex}`);
      if (anchor === undefined) {
        throw new Error(`у метки струны ${label.stringIndex} нет линии струны-якоря`);
      }
      expect(label.yPx).toBe(anchor.yPx);
      expect(label.xPx).toBe(anchor.leftPx - theme.tuningLabelGapPx);
    }
  });

  it('метки читаются снизу вверх E, A, D, G: низкая струна внизу (классическая табулатура, №2)', () => {
    const { notebook, plan } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const system0 = byKind(plan.primitives, 'tuningLabel')
      .filter((label) => label.lineId === tabA.id && label.systemIndex === 0)
      .sort((a, b) => a.yPx - b.yPx);
    expect(system0.map((label) => label.text)).toEqual(['G', 'D', 'A', 'E']);
  });

  it('метки ставятся в каждой системе перенесённой таб-строки (wideLine)', () => {
    const notebook = wideLineNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const entry = layout.ribbon[0];
    if (entry === undefined || entry.kind !== 'tab') {
      throw new Error('layout сломан: ожидали таб-строку в ленте');
    }
    expect(entry.systems.length).toBeGreaterThanOrEqual(2);
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const labels = byKind(plan.primitives, 'tuningLabel');
    for (const system of entry.systems) {
      const inSystem = labels.filter((label) => label.systemIndex === system.index);
      expect(inSystem).toHaveLength(entry.stringCount);
    }
  });

  it('midiToNoteName: базовые имена и полутона с диезом (модель — MIDI-числа, №2)', () => {
    // Дефолтный строй баса v1 (№2): E1 A1 D2 G2.
    expect(midiToNoteName(28)).toBe('E');
    expect(midiToNoteName(33)).toBe('A');
    expect(midiToNoteName(38)).toBe('D');
    expect(midiToNoteName(43)).toBe('G');
    // Полутон — с диезом; октавный заворот стабилен для любых MIDI-чисел.
    expect(midiToNoteName(30)).toBe('F#');
    expect(midiToNoteName(24)).toBe('C');
    expect(midiToNoteName(60)).toBe('C');
  });

  it('паддинги рамки равны: буквы строя прижаты слева на padPx, как струны справа (№2)', () => {
    const { notebook, plan } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const frame = byKind(plan.primitives, 'rowBandFrame').find((f) => f.lineId === tabA.id);
    const strings = byKind(plan.primitives, 'stringLine').filter(
      (p) => p.lineId === tabA.id && p.systemIndex === 0,
    );
    const labels = byKind(plan.primitives, 'tuningLabel').filter(
      (p) => p.lineId === tabA.id && p.systemIndex === 0,
    );
    if (frame === undefined || strings.length === 0 || labels.length === 0) {
      throw new Error('план сломан: нет рамки/струн/меток таб-строки');
    }
    // Правый паддинг: конец струн → правый край рамки = padPx (струны системы
    // одной ширины).
    const stringEndPx = strings[0].xPx + strings[0].widthPx;
    for (const line of strings) {
      expect(line.xPx + line.widthPx).toBe(stringEndPx);
    }
    expect(frame.xPx + frame.widthPx - stringEndPx).toBe(FRAME_PAD_PX);
    // Левый паддинг: левый край САМОЙ ШИРОКОЙ буквы → левый край рамки = тот
    // же padPx (моно: ширина имени = длина × advance; тест без опции —
    // fallback-advance равен ADVANCE_PX).
    const lettersLeftPx = Math.min(...labels.map((l) => l.xPx - l.text.length * ADVANCE_PX));
    expect(lettersLeftPx - frame.xPx).toBe(FRAME_PAD_PX);
  });

  it('резерв оборачивает самую широкую метку документа: F# (2 символа) шире EADG (№2)', () => {
    // Строй с диезом во ВСЕХ таб-строках: центральный блок один, резерв — по
    // самому широкому имени документа (F#), иначе буквы строки с диезом
    // вылезли бы за резервы строк без диезов.
    const base = demoNotebookFixture();
    const notebook = {
      ...base,
      lines: base.lines.map((line) =>
        line.kind === 'tab' ? { ...line, tuning: [30, 35, 40, 45] } : line,
      ),
    };
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const tab = notebook.lines[1];
    if (tab.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    const frame = byKind(plan.primitives, 'rowBandFrame').find((f) => f.lineId === tab.id);
    const labels = byKind(plan.primitives, 'tuningLabel').filter(
      (p) => p.lineId === tab.id && p.systemIndex === 0,
    );
    const strings = byKind(plan.primitives, 'stringLine').filter(
      (p) => p.lineId === tab.id && p.systemIndex === 0,
    );
    if (frame === undefined || labels.length === 0 || strings.length === 0) {
      throw new Error('план сломан: нет рамки/меток/струн таб-строки');
    }
    const lettersLeftPx = Math.min(...labels.map((l) => l.xPx - l.text.length * ADVANCE_PX));
    // Паддинг слева по-прежнему padPx — рамка не пересекает ни одну букву.
    expect(lettersLeftPx - frame.xPx).toBe(FRAME_PAD_PX);
    // Резерв ровно на один advance шире, чем у EADG-документа: F# = 2 символа
    // → 6 + 2·10 = 26 px против 6 + 1·10 = 16 px.
    const stringStartPx = strings[0].xPx;
    expect(stringStartPx - theme.tuningLabelGapPx - lettersLeftPx).toBe(2 * ADVANCE_PX);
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

  it('опциональные входы пробрасываются в строитель: selection строит подсветку, rowHandles: false — план без зон захвата', () => {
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
    expect(composed.rowFrameZones).toEqual([]);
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
    // Верх системы — из ПЛАНА: верхняя линия струн стоит на верхе слота
    // (stringYChars[0] = 0, №2), а сама система сдвинута доращиванием
    // межстрочных зон (ревизия Т1 №2) — базовый пересчёт от DOC_TOP больше
    // не авторитетен. Верхняя линия несёт последнюю модельную струну:
    // низкая внизу (№2) — при 4 струнах это струна 3.
    const systemTopPx = byKind(plan.primitives, 'stringLine').find(
      (primitive) =>
        primitive.lineId === tabA.id && primitive.systemIndex === 0 && primitive.stringIndex === 3,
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
    // линия струны по y; слагаемые пина: сдвиг 57 + резерв меток 16.
    expect(LEFT_OFFSET_PX + TUNING_MARGIN_PX).toBe(73);
    expect(digit.xPx).toBe(
      LEFT_OFFSET_PX + TUNING_MARGIN_PX + (laidOut.xChars + laidOut.widthChars / 2) * ADVANCE_PX,
    );
    // Струна 3 — верхняя линия после переворота (низкая внизу, №2):
    // позиция строки струн = 4−1−3 = 0.
    const stringCount = tabLayoutA.stringYChars.length;
    expect(digit.yPx).toBe(systemTopPx + tabLayoutA.stringYChars[stringCount - 1 - 3] * ADVANCE_PX);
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
    // Верх системы 0 — из ПЛАНА (верхняя линия системы; после переворота она
    // несёт последнюю модельную струну — низкая внизу, №2; сдвиг доращивания
    // межстрочных зон уже внутри, ревизия Т1 №2). Базовый пин «32 + 60 = 92»
    // заменён якорем плана.
    const systemTopPx = byKind(plan.primitives, 'stringLine').find(
      (primitive) =>
        primitive.lineId === tabA.id &&
        primitive.systemIndex === system.index &&
        primitive.stringIndex === 3,
    )?.yPx;
    expect(systemTopPx).toBeDefined();
    if (systemTopPx === undefined) {
      return;
    }
    const bottomStringYPx =
      tabLayoutA.stringYChars[tabLayoutA.stringYChars.length - 1] * ADVANCE_PX;
    // x черты: слагаемые сдвига — 20 (центрирование) + 40 (отступ ключа).
    expect(barline.xPx).toBe(
      LEFT_OFFSET_PX + TUNING_MARGIN_PX + (column.xChars + column.widthChars / 2) * ADVANCE_PX,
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
    // Верх системы, куда доехала колонка 29, — из ПЛАНА (верхняя линия этой
    // системы; после переворота несёт модельную струну 3 — низкая внизу, №2;
    // сдвиг доращивания зон уже внутри, ревизия Т1 №2). Старый
    // базовый проход по высотам систем заменён якорем плана.
    const systemTopPx = byKind(plan.primitives, 'stringLine').find(
      (primitive) =>
        primitive.lineId === tabA.id &&
        primitive.systemIndex === system.index &&
        primitive.stringIndex === 3,
    )?.yPx;
    expect(systemTopPx).toBeDefined();
    if (systemTopPx === undefined) {
      return;
    }
    // x каждого текста = сдвиг центрирования (№23) + левый край его колонки
    // (№24), а не центр и не ширина текста. Слагаемые: 57 + 16 = 73 (пин №23).
    expect(LEFT_OFFSET_PX + TUNING_MARGIN_PX).toBe(73);
    const expectedX = LEFT_OFFSET_PX + TUNING_MARGIN_PX + laidOut!.xChars * ADVANCE_PX;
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
  it('«Разминка по гамме E» (190 px) в полосу 236 px — одна строка (центральный блок)', () => {
    // Центральный блок (ревизия Т1 №2): полосу переноски задаёт ширина
    // таб-полосы. Документ 330: ось 274, цель расклада тем же хелпером, что
    // и экран (layoutTargetWidthChars → 27 символа → полоса 16 + 22·10 =
    // 236 px ≤ оси — блок помещается без зажима). Текст 190 px влезает.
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
    const narrowBandPx = TUNING_MARGIN_PX + narrowStripChars * ADVANCE_PX;
    expect(narrowStripChars).toBe(22);
    expect(narrowBandPx).toBe(236);
    expect(narrowBandPx).toBeLessThanOrEqual(narrowAxisWidthPx); // без зажима
    const rows = byKind(plan.primitives, 'textRow');
    const firstLineRows = rows.filter(
      (primitive) => primitive.lineId === demoTextRowId(notebook, 0),
    );
    expect(firstLineRows.map((primitive) => primitive.text)).toEqual(['Разминка по гамме E']);
    // Пины переноса (№6): «Разминка по гамме E» = 19 символов = 190 px —
    // влезает в полосу 236 px целиком.
    expect(fakeMeasurer.measureTextWidthPx('Разминка по гамме E')).toBe(190);
    // Каждая строка переноса укладывается в полосу по measurer (№6).
    for (const primitive of firstLineRows) {
      expect(fakeMeasurer.measureTextWidthPx(primitive.text)).toBeLessThanOrEqual(narrowBandPx);
    }
    // x строки — центр своей измеренной ширины в полосе (№7): блок
    // центрирован (остаток оси 38 / 2 = 19), полоса [47, 283], строка 190 px
    // → x = 47 + (236 − 190)/2 = 70. y — верхний отступ документа + отступ
    // темы (№32, №7).
    const narrowBandLeftPx = CONTENT_INSET_PX + (narrowAxisWidthPx - narrowBandPx) / 2;
    expect(narrowBandLeftPx).toBe(47);
    expect(firstLineRows[0].xPx).toBe(narrowBandLeftPx + (narrowBandPx - 190) / 2);
    expect(firstLineRows[0].xPx).toBe(70);
    expect(firstLineRows[0].yPx).toBe(DOC_TOP_PX + theme.textLinePaddingPx);
  });

  it('перенос по полосе следует за раскладом: уже полоса — больше строк (ревизия Т1 №2)', () => {
    // Полосу переноски задаёт ширина таб-полосы (центральный блок): на одном
    // widthPx 240 ось одна, но полоса зависит от цели расклада. Цели 18 и 12
    // символов → полосы 16+15·10 = 166 и 16+10·10 = 116 px — «Разминка по
    // гамме E» (190 px) переносится на 2 строки, но по-разному (166 vs 184);
    // цель 60 → 550 px, зажимается осью 184.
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
      layoutNotebook(notebook, { widthChars: 10 }),
      options,
    );
    const firstLineId = demoTextRowId(notebook, 0);
    const rowsOf = (plan: ReturnType<typeof buildNotebookDrawPlan>) =>
      byKind(plan.primitives, 'textRow').filter((row) => row.lineId === firstLineId);
    const rowsCoherent = rowsOf(planCoherent);
    const rowsWide = rowsOf(planWide);
    const rowsManual = rowsOf(planManual);
    // Цель 18 символов → полоса 166 (≤ оси 184, без зажима) — перенос по
    // 166: «Разминка по гамме» (170) уже не влезает. Цель 60 — полоса зажима
    // ется осью 184: по ней куски крупнее. Перенос реально следует за полосой.
    expect(rowsCoherent.map((row) => row.text)).toEqual(['Разминка по', 'гамме E']);
    expect(rowsWide.map((row) => row.text)).toEqual(['Разминка по гамме', 'E']);
    for (const row of rowsWide) {
      expect(fakeMeasurer.measureTextWidthPx(row.text)).toBeLessThanOrEqual(184);
    }
    // Ручная цель 10 символов → полоса 16 + 8·10 = 96 px (≤ оси) — уже
    // полоса, больше строк: три куска.
    expect(rowsManual.map((row) => row.text)).toEqual(['Разминка', 'по гамме', 'E']);
    for (const row of rowsManual) {
      expect(fakeMeasurer.measureTextWidthPx(row.text)).toBeLessThanOrEqual(96);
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
      (primitive) => primitive.lineId === demoTextRowId(notebook, 0),
    );
    expect(firstLine).toBeDefined();
    expect(firstLine?.yPx).toBe(theme.documentTopPaddingPx + padding);

    // Текст-строка 0 начинается с y=theme.documentTopPaddingPx. Верх ЯЧЕЙКИ
    // таб-строки A (строка ленты 1) — верх её рамки (ревизия «рамка-якорь»,
    // ТЗ этапа 7 §11.3): стык полос 0/1 проходит по верхнему пунктиру таба.
    // Струна A остаётся на верхе КОНТЕНТА — рамка поднимается над ней на
    // паддинг и полвысоты глифа цифры (padPx + digitGlyphHalfPx = 18px над
    // верхом слота); межстрочная зона доращена до 2·padPx + minGapPx
    // (ревизия Т1 №2), поэтому базовая формула «docTop + lineHeight +
    // 2·отступ» по-прежнему не верх системы.
    const tabAStrings = byKind(plan.primitives, 'stringLine').filter(
      (primitive) => primitive.lineId === notebook.lines[1].id && primitive.systemIndex === 0,
    );
    const minTabAY = Math.min(...tabAStrings.map((primitive) => primitive.yPx));
    expect(minTabAY).toBe(plan.rowOffsetsPx[1] + FRAME_PAD_PX + DIGIT_HALF_PX);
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
    // Узкая полоса: ручная цель 12 символов → полоса 16 + floor(12·0.85)·10 =
    // 116 px — уже оси (184): «Разминка по гамме E» (190 px) и
    // «Проверь звучание» (160 px) переносятся, «Переход на A» (120 px)
    // влезает. Перенос идёт по ширине таб-полосы (центральный блок,
    // ревизия Т1 №2).
    const manualStripChars = systemCapacity(12).stripWidthChars;
    const manualBandPx = TUNING_MARGIN_PX + manualStripChars * ADVANCE_PX;
    expect(manualStripChars).toBe(10);
    expect(manualBandPx).toBe(116);
    const manualLayout = layoutNotebook(notebook, { widthChars: 12 });
    const narrow = buildNotebookDrawPlan(notebook, manualLayout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: 240,
      measurer: fakeMeasurer,
    });
    // Число строк переноса каждой сборки = сумма wrapTextLine по строкам
    // полос (временная адаптация Т2а S4: каждая строка полосы — запись
    // layout) с шириной полосы СВОЕГО расклада — ровно то, что считает план (№14).
    const expectedRows = (stripChars: number): number =>
      notebook.lines.reduce((sum, line) => {
        if (line.kind !== 'text-band') {
          return sum;
        }
        const bandPx = TUNING_MARGIN_PX + stripChars * ADVANCE_PX;
        return (
          sum +
          line.lines.reduce(
            (s, member) => s + wrapTextLine(member.text, bandPx, fakeMeasurer).length,
            0,
          )
        );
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

  it('перевод строки — видимый разрыв абзацев; табуляция внутри абзаца — пробел (ревизия ADR-0005 п. 5)', () => {
    const notebook = demoNotebookFixture();
    // Строка 0 демо-ленты — полоса из одной текст-строки (Т2а A1).
    const band0 = notebook.lines[0];
    if (band0 === undefined || band0.kind !== 'text-band' || band0.lines[0] === undefined) {
      throw new Error('фикстура сломана: строка 0 не полоса с текст-строкой');
    }
    const textLine = band0.lines[0];
    const withBreaks: Notebook = {
      ...notebook,
      lines: notebook.lines.map((line) =>
        line.id === band0.id && line.kind === 'text-band'
          ? { ...line, lines: [{ ...textLine, text: 'Разминка\nпо\tгамме\n\nE' }] }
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
    // '\n' — видимый разрыв: абзацы переносятся независимо, '\n\n' даёт
    // видимую пустую строку; табуляция ВНУТРИ абзаца остаётся пробелом
    // (ревизия ADR-0005 п. 5, правка «\n — видимый перенос» 2026-12-06).
    const rows = byKind(plan.primitives, 'textRow').filter(
      (primitive) => primitive.lineId === textLine.id,
    );
    expect(rows.map((primitive) => primitive.text)).toEqual(['Разминка', 'по гамме', '', 'E']);
    // Каждый фрагмент свободен от управляющих символов (рисуется как одна строка).
    for (const primitive of rows) {
      expect(primitive.text).not.toMatch(/[\n\r\t]/);
    }
  });

  it('объединённая строка («Проверь звучание\\nTg»): высота рамки = числу видимых строк', () => {
    const notebook = demoNotebookFixture();
    const band0 = notebook.lines[0];
    if (band0 === undefined || band0.kind !== 'text-band' || band0.lines[0] === undefined) {
      throw new Error('фикстура сломана: строка 0 не полоса с текст-строкой');
    }
    const textLine = band0.lines[0];
    // Модель объединённой строки уже хранит '\n' (Т2а S6); рендер обязан
    // показать обе строки и вырастить рамку ровно на две строки переноса.
    const merged: Notebook = {
      ...notebook,
      lines: notebook.lines.map((line) =>
        line.id === band0.id && line.kind === 'text-band'
          ? { ...line, lines: [{ ...textLine, text: 'Проверь звучание\nTg' }] }
          : line,
      ),
    };
    const layout = layoutNotebook(merged, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(merged, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const rows = byKind(plan.primitives, 'textRow').filter(
      (primitive) => primitive.lineId === textLine.id,
    );
    expect(rows.map((primitive) => primitive.text)).toEqual(['Проверь звучание', 'Tg']);
    const frames = byKind(plan.primitives, 'rowBandFrame').filter(
      (frame) => frame.lineId === textLine.id,
    );
    expect(frames).toHaveLength(1);
    expect(frames[0].heightPx).toBe(
      2 * theme.fonts.textLine.lineHeight + 2 * theme.textLinePaddingPx,
    );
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
    expect(lineIds.has(demoTextRowId(notebook, 0))).toBe(false);
    expect(lineIds.has(notebook.lines[1].id)).toBe(false);
    expect(lineIds.has(demoTextRowId(notebook, 2))).toBe(true);
    expect(lineIds.has(notebook.lines[3].id)).toBe(true);
    expect(lineIds.has(demoTextRowId(notebook, 4))).toBe(false);

    // Окно режет примитивы, но не геометрию документа (№28): y абсолютны,
    // высота документа — как у полного плана.
    expect(windowed.heightPx).toBe(full.heightPx);
    const textRows = byKind(windowed.primitives, 'textRow');
    const fullTextRows = byKind(full.primitives, 'textRow');
    const row2Full = fullTextRows.filter(
      (primitive) => primitive.lineId === demoTextRowId(notebook, 2),
    );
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

// ─── (g) Зоны захвата в рамках каждой системы (ТЗ этапа 7 Т2) ───────────────

describe('(g) зоны захвата — по прямоугольнику рамки каждой системы (Т2)', () => {
  it('по зоне на каждую систему таб-строки: rect = прямоугольник рамки, lineId один у всех систем', () => {
    const { notebook, layout, plan } = buildDemoPlan();
    const systemCount = layout.ribbon.reduce(
      (sum, entry) => (entry.kind === 'tab' ? sum + entry.systems.length : sum),
      0,
    );
    const frames = byKind(plan.primitives, 'rowBandFrame');
    // Зон ровно по числу рамок документа (таб-системы + члены полос): новых
    // измерений нет — rect зоны = прямоугольник рамки (№14).
    expect(plan.rowFrameZones).toHaveLength(frames.length);
    // Слагаемые пина сдвига: 57 + 16 = 73 — правый край резерва ровно на
    // левом крае полосы (57 + 16 = 73). Резерв остаётся слева: в нём метки
    // строя (№2); рамки стоят в его полях — центральный блок (Т1 №2).
    expect(LEFT_OFFSET_PX).toBe(57);
    expect(LEFT_OFFSET_PX + TUNING_MARGIN_PX).toBe(73);
    for (const zone of plan.rowFrameZones) {
      const frame = frames.find(
        (candidate) => candidate.lineId === zone.lineId && candidate.yPx === zone.rect.yPx,
      );
      expect(frame).toBeDefined();
      expect(zone.rect).toEqual({
        xPx: frame?.xPx,
        yPx: frame?.yPx,
        widthPx: frame?.widthPx,
        heightPx: frame?.heightPx,
      });
      expect(zone.rect.heightPx).toBeGreaterThan(0);
    }
    // Все зоны систем одной таб-строки несут один lineId: захват в рамке
    // любой системы — контейнер этой строки (ревизия 2 плана Т2). У полос
    // текст-строк зоны носят id членов — каждый сегмент свой контейнер.
    for (const entry of layout.ribbon) {
      if (entry.kind !== 'tab') {
        continue;
      }
      const lineZones = plan.rowFrameZones.filter((zone) => zone.lineId === entry.lineId);
      expect(lineZones).toHaveLength(entry.systems.length);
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
    // Пин арифметики из задачи (ревизия Т1): 28 + (444 − (16 + 370)) / 2 =
    // 28 + 29 = 57 px — центрирование во ВНУТРЕННЕЙ ширине, за полями
    // документа documentSidePaddingPx и padPx рамки.
    expect(
      CONTENT_INSET_PX +
        Math.max(0, (INNER_WIDTH_PX - (TUNING_MARGIN_PX + STRIP_CHARS * ADVANCE_PX)) / 2),
    ).toBe(57);
    expect(offset).toBe(57);
    const expectedX = (strip: number) =>
      CONTENT_INSET_PX +
      Math.max(0, (INNER_WIDTH_PX - (TUNING_MARGIN_PX + strip * ADVANCE_PX)) / 2);
    expect(expectedX(STRIP_CHARS)).toBe(offset);

    // Каждая система: левый край струн = сдвиг + отступ; правый край блока —
    // по центру документа в сумме со сдвигом.
    const strings = byKind(plan.primitives, 'stringLine');
    for (const line of strings) {
      if (line.kind !== 'stringLine') {
        continue;
      }
      expect(line.xPx).toBe(offset + TUNING_MARGIN_PX);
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
      expect(digit.xPx).toBeGreaterThan(offset + TUNING_MARGIN_PX);
    }
    // Зоны захвата = рамки (Т2): обе стоят в полях резервов — x = сдвиг −
    // padPx ровно (центральный блок, Т1 №2).
    for (const zone of plan.rowFrameZones) {
      expect(zone.rect.xPx).toBe(offset - FRAME_PAD_PX);
    }
    // Систем несколько и они в разных таб-строках (сдвиг общий, не по строке).
    const lineIds = new Set(strings.map((line) => (line.kind === 'stringLine' ? line.lineId : '')));
    expect(lineIds.size).toBeGreaterThan(1);
    expect(notebook.lines.length).toBe(DEMO_ROWS);
  });

  it('документ уже блока: сдвиг зажат max(0, …) — контент у левого отступа (ревизия Т1)', () => {
    const notebook = demoNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    // Узкая ширина: на 10 px уже блока «резерв + полоса» (16 + 370 = 386):
    // 386 − 10 = 376; внутренняя ширина = 376 − 2·28 = 320.
    const narrowPx = TUNING_MARGIN_PX + STRIP_CHARS * ADVANCE_PX - 10;
    expect(narrowPx).toBe(376); // 386 − 10
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: narrowPx,
      measurer: fakeMeasurer,
    });
    // Остаток центрирования отрицателен ((320 − 386)/2 = −33 < 0) и зажат
    // max(0, …) в 0: сдвиг = contentInsetPx = 28 — контент у ЛЕВОГО ОТСТУПА,
    // за полями документа и padPx рамки (ревизия Т1), не у самого края.
    const rawLeftover =
      (narrowPx - 2 * CONTENT_INSET_PX - (TUNING_MARGIN_PX + STRIP_CHARS * ADVANCE_PX)) / 2;
    expect(rawLeftover).toBeLessThan(0);
    expect(Math.max(0, rawLeftover)).toBe(0);
    for (const line of byKind(plan.primitives, 'stringLine')) {
      if (line.kind !== 'stringLine') {
        continue;
      }
      expect(line.xPx).toBe(CONTENT_INSET_PX + TUNING_MARGIN_PX); // сдвиг = 28
    }
    // Зоны захвата = рамки (Т2): у вырожденного расклада — ось зажата,
    // рамки [contentInset − padPx, …].
    for (const zone of plan.rowFrameZones) {
      expect(zone.rect.xPx).toBe(CONTENT_INSET_PX - FRAME_PAD_PX);
    }
    // Цифры и тексты колонок прижаты к левому отступу без отрицательного
    // сдвига: левее отступа ключа никто не уехал.
    const minDigitX = Math.min(...byKind(plan.primitives, 'fretDigit').map((d) => d.xPx));
    expect(minDigitX).toBeGreaterThanOrEqual(CONTENT_INSET_PX + TUNING_MARGIN_PX);
  });

  it('каждая строка переноса центрирована по своей измеренной ширине (№7)', () => {
    // Документ 240: цель 18 символов → полоса 16 + 15·10 = 166 < оси 184 —
    // блок центрируется с зазором 9 px; перенос и центрирование — по полосе.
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
      TUNING_MARGIN_PX + narrowStripChars * ADVANCE_PX,
      narrowWidthPx - 2 * CONTENT_INSET_PX,
    );
    expect(narrowStripChars).toBe(15);
    expect(narrowBandPx).toBe(166);
    const narrowBandLeftPx =
      CONTENT_INSET_PX + (narrowWidthPx - 2 * CONTENT_INSET_PX - narrowBandPx) / 2;
    const firstLineRows = byKind(plan.primitives, 'textRow').filter(
      (primitive) => primitive.lineId === demoTextRowId(notebook, 0),
    );
    // «Разминка по гамме E» = 19 симв. = 190 px > 184 — две строки переноса.
    expect(firstLineRows.length).toBe(2);
    for (const row of firstLineRows) {
      const rowWidth = fakeMeasurer.measureTextWidthPx(row.text);
      // Влезающая в полосу строка — по центру полосы; перепуск (шире полосы,
      // ADR-0004 п. 3) — у левого края блока: max(0, …) страхует узкий блок.
      expect(row.xPx).toBe(narrowBandLeftPx + Math.max(0, (narrowBandPx - rowWidth) / 2));
    }
    // Перенос по полосе 166: «Разминка по» = 110 px и «гамме E» = 70 px —
    // обе центрируются в полосе.
    expect(firstLineRows[0].xPx).toBe(narrowBandLeftPx + (166 - 110) / 2); // 65
    expect(firstLineRows[1].xPx).toBe(narrowBandLeftPx + (166 - 70) / 2); // 85
    // На СТАНДАРТНОЙ ширине 500 текст-строка центрируется в полосе (386 px):
    // «Переход на A» = 12 симв. → 57 + (386 − 120)/2 = 190.
    const { plan: widePlan } = buildDemoPlan();
    const wideRow = byKind(widePlan.primitives, 'textRow').find(
      (primitive) => primitive.text === 'Переход на A',
    );
    expect(wideRow).toBeDefined();
    if (wideRow !== undefined) {
      const wideBandWidthPx = TUNING_MARGIN_PX + STRIP_CHARS * ADVANCE_PX;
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
      if (entry.kind === 'text-band') {
        // Полоса (Т2а): одна ячейка на полосу — высота по самому высокому
        // члену (демо-полосы — одиночки: сегмент = вся ширина).
        let maxRows = 0;
        for (const member of entry.members) {
          const rows = wrapRowsForTest(member.text, INNER_WIDTH_PX);
          if (rows > maxRows) {
            maxRows = rows;
          }
        }
        rowsSum += maxRows * theme.fonts.textLine.lineHeight + 2 * theme.textLinePaddingPx;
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
      (primitive) => primitive.lineId === demoTextRowId(notebook, 0),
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
      stringIndex: 2,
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
    expect(frame.stringIndex).toBe(2);
    expect(frame.systemIndex).toBe(0);
    // Границы по колонке из layout (№20) и по струне из stringYChars (№2):
    // слагаемые — сдвиг центрирования (№23) + отступ ключа (№36).
    const stripLeftPx = LEFT_OFFSET_PX + TUNING_MARGIN_PX;
    expect(frame.xPx).toBe(stripLeftPx + laidOut.xChars * ADVANCE_PX);
    expect(frame.widthPx).toBe(laidOut.widthChars * ADVANCE_PX);
    // Верх системы — из ПЛАНА (верхняя линия; после переворота несёт модельную
    // струну 3 — низкая внизу, №2; сдвиг доращивания зон внутри, ревизия Т1 №2):
    // базовый пересчёт от DOC_TOP больше не авторитетен.
    const systemTopPx = selected.primitives.find(
      (primitive): primitive is Extract<DrawPrimitive, { kind: 'stringLine' }> =>
        primitive.kind === 'stringLine' &&
        primitive.lineId === tabA.id &&
        primitive.systemIndex === 0 &&
        primitive.stringIndex === 3,
    )?.yPx;
    expect(systemTopPx).toBeDefined();
    // Струна 2 — вторая линия сверху после переворота (низкая внизу, №2):
    // позиция строки струн = stringCount−1−2 — верх рамки не зажат.
    const stringCount = layoutA.stringYChars.length;
    const stringYPx = (systemTopPx ?? 0) + layoutA.stringYChars[stringCount - 1 - 2] * ADVANCE_PX;
    // Рамка ячейки: по границам зоны ячейки — полоса [max(верх системы, y−advance),
    // y+advance] (№5); у струны 2 (не верхней) верх не зажат.
    expect(frame.yPx).toBe(stringYPx - ADVANCE_PX);
    expect(frame.heightPx).toBe(ADVANCE_PX * 2);

    // Верхняя модельная струна (3 при строе из 4, низкая внизу — №2): рамка
    // зажата к верху системы (№5) — верх рамки = верх системы, высота — advance.
    const topSelection: SelectionTarget = { ...selection, stringIndex: 3 };
    const topSelected = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      selection: topSelection,
    });
    const topFrames = topSelected.primitives.filter(
      (primitive): primitive is Extract<DrawPrimitive, { kind: 'selectionCellFrame' }> =>
        primitive.kind === 'selectionCellFrame',
    );
    expect(topFrames).toHaveLength(1);
    const topFrame = topFrames[0];
    if (topFrame === undefined) {
      return;
    }
    expect(topFrame.stringIndex).toBe(3);
    expect(topFrame.yPx).toBe(systemTopPx);
    expect(topFrame.heightPx).toBe(ADVANCE_PX);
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
    const stripLeftPx = LEFT_OFFSET_PX + TUNING_MARGIN_PX;
    expect(band.xPx).toBe(stripLeftPx + laidOut.xChars * ADVANCE_PX);
    // Верх системы — из ПЛАНА (верхняя линия; после переворота несёт модельную
    // струну 3 — низкая внизу, №2; сдвиг доращивания зон внутри, ревизия Т1 №2).
    const bandSystemTopPx = selected.primitives.find(
      (primitive): primitive is Extract<DrawPrimitive, { kind: 'stringLine' }> =>
        primitive.kind === 'stringLine' &&
        primitive.lineId === tabA.id &&
        primitive.systemIndex === 0 &&
        primitive.stringIndex === 3,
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
    const otherLineId = demoTextRowId(notebook, 0);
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
    const stripLeftPx = LEFT_OFFSET_PX + TUNING_MARGIN_PX;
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
      lineId: demoTextRowId(notebook, 0),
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

  it('текст-строка из одних пробельных символов: пустая строка переноса на каждый абзац', () => {
    const gen = createIdGenerator();
    const inserted = insertLine(emptyNotebookFixture(), createTextLine('  \n\t', gen), 0, gen);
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
    // '  \n\t' — два чисто-пробельных абзаца: каждая даёт видимую пустую
    // строку (ревизия ADR-0005 п. 5: '\n' — разрыв).
    const rows = byKind(plan.primitives, 'textRow');
    expect(rows).toHaveLength(2);
    expect(rows[0].text).toBe('');
    expect(rows[1].text).toBe('');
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
    const inserted = insertLine(nb, createTextLine(`Строка ${index}`, gen), nb.lines.length, gen);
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

/**
 * Опции правочного плана (с ручками и рамками) для фикстур вне demo-сборки:
 * единый вход для buildTextPlusTabPlan и ПИН-ПАРИТЕТА (№14).
 */
const editPlanOptions = {
  theme,
  advancePx: ADVANCE_PX,
  widthPx: WIDTH_PX,
  measurer: fakeMeasurer,
} as const;

/**
 * Фикстура «текст-строка + таб·1»: минимальная тетрадь с обоими видами
 * строк — 12-символьный текст (одна строка переноса) и таб-строка на
 * 8 колонок по 4 символа = 32 ≤ полосы 37 (ровно одна система). Ровно
 * 2 рамки и один стык полос 0/1 — численность отчёта предсказуема.
 * Вынесена на уровень модуля (общая для метрики §10 п.4 и ПИН-ПАРИТЕТА
 * §11.3 — единая точка фикстуры, №14).
 */
function buildTextPlusTabNotebook(): Notebook {
  const gen = createIdGenerator();
  const insertedText = insertLine(
    emptyNotebookFixture(),
    createTextLine('Переход на A', gen),
    0,
    gen,
  );
  if (!insertedText.ok) {
    throw new Error('фикстура сломана: вставка текст-строки отказала');
  }
  const insertedTab = insertLine(insertedText.value, createTabLine(8, gen), 1, gen);
  if (!insertedTab.ok) {
    throw new Error('фикстура сломана: вставка таб-строки отказала');
  }
  return insertedTab.value;
}

/** Правочный план фикстуры «текст + таб·1» (метрика §10 п.4). */
function buildTextPlusTabPlan(): NotebookDrawPlan {
  const notebook = buildTextPlusTabNotebook();
  const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
  return buildNotebookDrawPlan(notebook, layout, editPlanOptions);
}

describe('скролл-окно (№28): полная геометрия и таблица строк', () => {
  it('rowOffsetsPx/rowLineIds: границы всех строк [docTop … heightPx], выровнены с lineId', () => {
    const { notebook, plan } = buildDemoPlan();
    expect(plan.rowLineIds).toEqual(planRowIds(notebook));
    expect(plan.rowOffsetsPx).toHaveLength(notebook.lines.length + 1);
    expect(plan.rowOffsetsPx[0]).toBe(theme.documentTopPaddingPx);
    expect(plan.rowOffsetsPx[plan.rowOffsetsPx.length - 1]).toBe(plan.heightPx);
    for (let index = 0; index < plan.rowOffsetsPx.length - 1; index += 1) {
      expect(plan.rowOffsetsPx[index]).toBeLessThan(plan.rowOffsetsPx[index + 1]);
    }

    // Каждый примитив лежит в границах своей строки ленты: [top, bottom).
    // Ревизия «рамка-якорь» (ТЗ этапа 7 §11.3): верх ЯЧЕЙКИ = верх рамки
    // строки, поэтому и рамка (rowBandFrame) подчиняется общему правилу —
    // её верх СОВПАДАЕТ с границей ячейки (ниже — прямой пин на равенство),
    // низ — внутри ячейки: хвостовой зазор «СОЗДАТЬ» ≥ minGapPx. Демо-лента
    // текст-первая: задокументированного residual «таб-строка первой»
    // (верх рамки 0 на padPx + digitGlyphHalfPx ВЫШЕ ячейки) здесь нет —
    // его пинит многосистемная фикстура в ПИН-ПАРИТЕТЕ.
    plan.primitives.forEach((primitive) => {
      // Индекс строки примитива: примитивы членов полосы несут СВОИ id
      // (рамки-сегменты, перенос, Т2а) — строка ряда резолвится по
      // rowMemberIds; id полосы несут только метка ручки ряда.
      let rowIndex = plan.rowLineIds.indexOf(primitive.lineId);
      if (rowIndex === -1) {
        rowIndex = plan.rowMemberIds.findIndex((members) => members.includes(primitive.lineId));
      }
      const topPx = plan.rowOffsetsPx[rowIndex];
      const bottomPx = plan.rowOffsetsPx[rowIndex + 1];
      const yPx = primitiveTopYPx(primitive);
      expect(yPx).toBeGreaterThanOrEqual(topPx);
      expect(yPx).toBeLessThan(bottomPx);
      if (primitive.kind === 'rowBandFrame') {
        // Прямой пин: верх РАМКИ-ЯКОРЯ строки (первая система — минимум yPx
        // среди рамок lineId) = верх ячейки. Рамки остальных систем сидят
        // внутри ячейки ниже якоря (общее правило выше их уже покрыло).
        const rowFrameTops = plan.primitives
          .filter(
            (candidate): candidate is RowBandFramePrimitive =>
              candidate.kind === 'rowBandFrame' && candidate.lineId === primitive.lineId,
          )
          .map((frame) => frame.yPx);
        expect(Math.min(...rowFrameTops)).toBe(topPx);
      }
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

/** План тетради на стандартном правочном входе тестов (editPlanOptions). */
function buildPlanOf(notebook: Notebook): NotebookDrawPlan {
  const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
  return buildNotebookDrawPlan(notebook, layout, editPlanOptions);
}

describe('delete-lines: партиция rowOffsetsPx непрерывна (№28, Т2а S3)', () => {
  it('после удаления члена полосы и таб-системы таблица строк остаётся непрерывной', () => {
    const original = bandedNotebookFixture();
    // Член пары «Правая» полосы (2 строки, длины 0.4/0.6) и таб-система A.
    const pair = original.lines[2];
    const tabA = original.lines[1];
    if (pair === undefined || pair.kind !== 'text-band' || pair.lines[1] === undefined) {
      throw new Error('тест сломан: в фикстуре нет пары в полосе');
    }
    if (tabA === undefined || tabA.kind !== 'tab') {
      throw new Error('тест сломан: в фикстуре нет таб-строки');
    }
    const deleted = deleteLines(original, [pair.lines[1].id, tabA.id]);
    if (!deleted.ok) {
      throw new Error(`фикстура сломана: удаление отказало: ${JSON.stringify(deleted.error)}`);
    }

    const before = buildPlanOf(original);
    const after = buildPlanOf(deleted.value);

    for (const entry of [
      { notebook: original, plan: before },
      { notebook: deleted.value, plan: after },
    ]) {
      // Таблица выровнена с лентой: строка плана = таб-система или член полосы
      // (адаптация чтения Т2а S4), у каждой — своя ячейка партиции (№28).
      expect(entry.plan.rowLineIds).toEqual(planRowIds(entry.notebook));
      expect(entry.plan.rowOffsetsPx).toHaveLength(planRowIds(entry.notebook).length + 1);
      // Партиция непрерывна: [docTop … heightPx] строго возрастает.
      expect(entry.plan.rowOffsetsPx[0]).toBe(theme.documentTopPaddingPx);
      expect(entry.plan.rowOffsetsPx[entry.plan.rowOffsetsPx.length - 1]).toBe(entry.plan.heightPx);
      for (let index = 0; index < entry.plan.rowOffsetsPx.length - 1; index += 1) {
        expect(entry.plan.rowOffsetsPx[index]).toBeLessThan(entry.plan.rowOffsetsPx[index + 1]);
      }
    }
    // Удаление сжало партицию: высота меньше — строки реально пересчитаны.
    expect(after.heightPx).toBeLessThan(before.heightPx);
    // Undo-симметрия: план восстановленной тетради — тот же, что до удаления
    // (undo возвращает прежнее состояние; план детерминирован, №14).
    const restored = buildPlanOf(original);
    expect(restored.primitives).toEqual(before.primitives);
    expect(restored.rowOffsetsPx).toEqual(before.rowOffsetsPx);
  });
});

describe('computeDrawWindow: перевод прокрутки в окно (№28)', () => {
  /**
   * План ленты из одних текст-строк. После ревизии Т1 №2 межстрочные зоны
   * доращиваются до 2·padPx + minGapPx (44 px при minGapPx 20 — З1/Т4;
   * было 27 px при 3px), поэтому фиксированный шаг
   * «60 px на строку» больше не служит пином — ожидаемые окна выводятся из
   * САМОЙ таблицы rowOffsetsPx (той же, что читает computeDrawWindow).
   * Ревизия «рамка-якорь» (§11.3) сменила СМЫСЛ границ таблицы (верх
   * ячейки = верх рамки), но не форму перевода прокрутки: зазоры «СОЗДАТЬ»
   * живут внутри владеющей ячейки и окно из зазора отвечает её строкой
   * (кейс в ПИН-ПАРИТЕТЕ).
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
    expect(sliced.rowFrameZones).toEqual([]);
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
    expect(empty.rowLineIds).toEqual(planRowIds(notebook));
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

describe('hideLineOfPlan: исключение захваченной строки из плана (ТЗ этапа 7 Т3)', () => {
  it('таб-строка исчезает целиком: примитивы всех систем, зоны тапа и зоны захвата убраны, остальные строки байт-в-байт те же', () => {
    const { notebook, plan } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA === undefined || tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: строка 1 ленты не таб-строка');
    }
    const hidden = hideLineOfPlan(plan, tabA.id);

    // Примитивов строки нет — рамки ВСЕХ систем, струны, цифры, черты,
    // тексты колонок несут один lineId и убираются фильтром разом.
    expect(plan.primitives.some((primitive) => primitive.lineId === tabA.id)).toBe(true);
    expect(hidden.primitives.some((primitive) => primitive.lineId === tabA.id)).toBe(false);
    // Остальные строки — те же примитивы в том же порядке (№14).
    expect(hidden.primitives).toEqual(
      plan.primitives.filter((primitive) => primitive.lineId !== tabA.id),
    );
    // Зоны тапа строки убраны; соседние — те же.
    expect(plan.hitZones.some((zone) => zone.target.lineId === tabA.id)).toBe(true);
    expect(hidden.hitZones).toEqual(plan.hitZones.filter((zone) => zone.target.lineId !== tabA.id));
    // Зоны захвата строки (по зоне на каждую систему) убраны; соседние — те же.
    expect(plan.rowFrameZones.some((zone) => zone.lineId === tabA.id)).toBe(true);
    expect(hidden.rowFrameZones).toEqual(
      plan.rowFrameZones.filter((zone) => zone.lineId !== tabA.id),
    );
  });

  it('геометрия не тронута (№28): высота и таблицы строк полные — восстановление без ре-лейаута', () => {
    const { notebook, plan } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA === undefined) {
      throw new Error('фикстура сломана: нет строки 1 ленты');
    }
    const hidden = hideLineOfPlan(plan, tabA.id);
    expect(hidden.widthPx).toBe(plan.widthPx);
    expect(hidden.heightPx).toBe(plan.heightPx);
    expect(hidden.rowOffsetsPx).toEqual(plan.rowOffsetsPx);
    expect(hidden.rowLineIds).toEqual(plan.rowLineIds);
    expect(hidden.rowMemberIds).toEqual(plan.rowMemberIds);
    expect(hidden.textRowCountByLine).toEqual(plan.textRowCountByLine);
    expect(hidden.resizeEdgeHandles).toEqual(plan.resizeEdgeHandles);
  });

  it('зоны скрытой строки молчат: тап и захват в её области — null, соседняя строка отвечает', () => {
    const { notebook, plan } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA === undefined || tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: строка 1 ленты не таб-строка');
    }
    const hidden = hideLineOfPlan(plan, tabA.id);
    const cellZone = plan.hitZones.find((zone) => zone.target.lineId === tabA.id);
    const frameZone = plan.rowFrameZones.find((zone) => zone.lineId === tabA.id);
    if (cellZone === undefined || frameZone === undefined) {
      throw new Error('фикстура сломана: у таб-строки нет зон');
    }
    const insidePoint = { xPx: cellZone.rect.xPx + 1, yPx: cellZone.rect.yPx + 1 };
    // Тап: в полном плане цель есть, в скрытом — null (строка не отрисована).
    expect(hitTestPlan(plan, insidePoint)).not.toBeNull();
    expect(hitTestPlan(hidden, insidePoint)).toBeNull();
    // Захват: worklet-скан и hit-test читают один список зон — тоже null.
    const framePoint = { xPx: frameZone.rect.xPx + 1, yPx: frameZone.rect.yPx + 1 };
    expect(hitTestRowFrameZone(plan, framePoint)?.lineId).toBe(tabA.id);
    expect(hitTestRowFrameZone(hidden, framePoint)).toBeNull();
    // Соседняя строка жива: её рамка отвечает (первая зона скрытого плана —
    // не скрытая строка по построению фильтра).
    const otherZone = hidden.rowFrameZones[0];
    if (otherZone === undefined) {
      throw new Error('фикстура сломана: после скрытия зон не осталось');
    }
    expect(
      hitTestRowFrameZone(hidden, {
        xPx: otherZone.rect.xPx + 1,
        yPx: otherZone.rect.yPx + 1,
      })?.lineId,
    ).toBe(otherZone.lineId);
  });

  it('член полосы: убраны его рамка-сегмент, перенос, зона и ручка ребра; соседний член и другие строки нетронуты', () => {
    const notebook = bandedNotebookFixture();
    const plan = buildPlanOf(notebook);
    const pair = notebook.lines[2];
    if (
      pair === undefined ||
      pair.kind !== 'text-band' ||
      pair.lines[0] === undefined ||
      pair.lines[1] === undefined
    ) {
      throw new Error('фикстура сломана: в полосе нет пары членов');
    }
    const leftId = pair.lines[0].id;
    const rightId = pair.lines[1].id;
    const hidden = hideLineOfPlan(plan, rightId);

    // Правый член исчез целиком: рамка-сегмент и строки переноса несут его id.
    expect(plan.primitives.some((primitive) => primitive.lineId === rightId)).toBe(true);
    expect(hidden.primitives.some((primitive) => primitive.lineId === rightId)).toBe(false);
    // Левый сосед — те же примитивы (рамка, перенос) в том же порядке.
    expect(hidden.primitives.filter((primitive) => primitive.lineId === leftId)).toEqual(
      plan.primitives.filter((primitive) => primitive.lineId === leftId),
    );
    // Зона захвата правого убрана, левого — на месте; ручка ребра — то же.
    expect(hidden.rowFrameZones.some((zone) => zone.lineId === rightId)).toBe(false);
    expect(hidden.rowFrameZones.some((zone) => zone.lineId === leftId)).toBe(true);
    expect(hidden.resizeEdgeHandles.some((zone) => zone.lineId === rightId)).toBe(false);
    expect(hidden.resizeEdgeHandles.some((zone) => zone.lineId === leftId)).toBe(true);
    // Все прочие строки ленты — те же примитивы в том же порядке (№14).
    expect(hidden.primitives).toEqual(
      plan.primitives.filter((primitive) => primitive.lineId !== rightId),
    );
  });

  it('композиция с окном (№28) коммутативна: скрытие до и после среза — один план', () => {
    const { notebook, plan } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA === undefined) {
      throw new Error('фикстура сломана: нет строки 1 ленты');
    }
    const window = { firstRow: 1, lastRow: 3 } as const;
    const hideThenWindow = applyDrawWindow(hideLineOfPlan(plan, tabA.id), window);
    const windowThenHide = hideLineOfPlan(applyDrawWindow(plan, window), tabA.id);
    expect(JSON.stringify(hideThenWindow)).toBe(JSON.stringify(windowThenHide));
  });

  it('детерминизм и не-мутация: повторный вызов идентичен, вход не изменён (№14)', () => {
    const { notebook, plan } = buildDemoPlan();
    const tabA = notebook.lines[1];
    if (tabA === undefined) {
      throw new Error('фикстура сломана: нет строки 1 ленты');
    }
    const before = JSON.stringify(plan);
    const first = hideLineOfPlan(plan, tabA.id);
    const second = hideLineOfPlan(plan, tabA.id);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
    expect(JSON.stringify(plan)).toBe(before);
    expect(first).not.toBe(plan);
  });

  it('неизвестный lineId — план без потерь: списки полной длины, геометрия нетронута', () => {
    const { plan } = buildDemoPlan();
    const hidden = hideLineOfPlan(plan, 'нет-такой-строки');
    expect(hidden.primitives).toEqual(plan.primitives);
    expect(hidden.hitZones).toEqual(plan.hitZones);
    expect(hidden.rowFrameZones).toEqual(plan.rowFrameZones);
    expect(hidden.resizeEdgeHandles).toEqual(plan.resizeEdgeHandles);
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

  it('фикстура ~48 строк: под лимитом текстуры — без предупреждения, окно верхнего прокрута без blank-out', () => {
    const { plan } = buildLongPlan(48);
    // 48 строк · 60 px + 32 отступ + доращивание межстрочных зон (ревизия
    // Т1 №2; З1/Т4: зазор minGapPx = 20px, стык +20px вместо +3px — осознанный
    // лимит этапа 6 сдвинулся с ~55 до ~48 строк) — высота больше базовой
    // суммы, но при плотности 2.0 остаётся под лимитом 8192 физ. px.
    const baseHeightPx = 48 * TEXT_LINE_HEIGHT_PX + theme.documentTopPaddingPx;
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
        // Blank-out нет: строка вьюпорта представлена в срезе примитивами
        // себя или своих членов (id полосы несут только ручки-зоны —
        // hit-геометрия; контентные примитивы несут id членов, Т2а).
        const rowIds = [lineId, ...(plan.rowMemberIds[index] ?? [])];
        expect(rowIds.some((id) => visibleLineIds.has(id))).toBe(true);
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

// ─── Зоны захвата (ТЗ этапа 7 Т2): hit-геометрия лонг-тапа контейнеров ──────

describe('зоны захвата (Т2): по зоне на каждую рамку — системы таб-строки и члены полос', () => {
  it('число зон = рамки документа: система таб-строки — своя зона, член полосы — своя (демо: строка A — 5 систем)', () => {
    const { layout, plan } = buildDemoPlan();
    const frames = byKind(plan.primitives, 'rowBandFrame');
    // Зон ровно по числу рамок (по одной на КАЖДУЮ rowBandFrame): у
    // многосистемной таб-строки контейнеров несколько — каждый захватывается
    // отдельно (ревизия 2 плана Т2).
    expect(plan.rowFrameZones).toHaveLength(frames.length);
    // Мульти-системность реально покрыта: у широкой строки A — 5 систем
    // (см. (g)), поэтому зон больше, чем строк ленты.
    expect(plan.rowFrameZones.length).toBeGreaterThan(plan.rowLineIds.length);
    expect(layout.ribbon.length).toBeGreaterThan(0);
  });

  it('rect каждой зоны = прямоугольник рамки-родителя (RowBandFramePrimitive той же системы/члена)', () => {
    const { plan } = buildDemoPlan();
    const frames = byKind(plan.primitives, 'rowBandFrame');
    expect(frames.length).toBeGreaterThan(0);
    for (const zone of plan.rowFrameZones) {
      const frame = frames.find(
        (candidate) => candidate.lineId === zone.lineId && candidate.yPx === zone.rect.yPx,
      );
      expect(frame).toBeDefined();
      expect(zone.rect).toEqual({
        xPx: frame?.xPx,
        yPx: frame?.yPx,
        widthPx: frame?.widthPx,
        heightPx: frame?.heightPx,
      });
    }
  });

  it('все зоны многосистемной таб-строки несут один lineId; зоны полосы — id членов', () => {
    const { layout, plan } = buildDemoPlan();
    for (const entry of layout.ribbon) {
      if (entry.kind === 'tab') {
        const zones = plan.rowFrameZones.filter((zone) => zone.lineId === entry.lineId);
        expect(zones).toHaveLength(entry.systems.length);
        continue;
      }
      // Полоса (Т2а): по зоне на КАЖДОГО члена — своя рамка-сегмент, свой
      // контейнер; id полосы в зонах не участвует.
      for (const member of entry.members) {
        const zones = plan.rowFrameZones.filter((zone) => zone.lineId === member.lineId);
        expect(zones).toHaveLength(1);
      }
    }
  });

  it('зоны лежат в границах своих ячеек ([верх рамки строки, верх рамки следующей), §11.3)', () => {
    const { plan } = buildDemoPlan();
    const indexByZoneOwner = new Map<string, number>();
    plan.rowLineIds.forEach((rowId, index) => {
      indexByZoneOwner.set(rowId, index);
      for (const memberId of plan.rowMemberIds[index] ?? []) {
        indexByZoneOwner.set(memberId, index);
      }
    });
    plan.rowFrameZones.forEach((zone) => {
      const index = indexByZoneOwner.get(zone.lineId);
      expect(index).toBeDefined();
      if (index === undefined) {
        return;
      }
      // Границы ячейки строки (№28, ревизия «рамка-якорь» §11.3): верх =
      // верх рамки строки, низ = верх рамки следующей. Зона — сама рамка:
      // сидит у верха ячейки; хвост ячейки под рамкой — зона «СОЗДАТЬ».
      expect(zone.rect.yPx).toBeGreaterThanOrEqual(plan.rowOffsetsPx[index]);
      expect(zone.rect.yPx + zone.rect.heightPx).toBeLessThanOrEqual(plan.rowOffsetsPx[index + 1]);
    });
  });

  it('зоны разных строк и систем не пересекаются: каждая точка зоны отвечает зоной той же строки (сеточная выборка)', () => {
    const { plan } = buildDemoPlan();
    // Сетка внутри каждой зоны (левый/верхний край включительно, правый/нижний
    // — нет, как в contains hit-test'а): каждая точка зоны обязана отвечать
    // зоной ТОЙ ЖЕ строки — чужая зона или пустота внутри зоны означали бы
    // пересечение (рамки разнесены зазором ≥ minGapPx, §11.3).
    const grid = (size: number): number[] => [0, size / 4, size / 2, (size * 3) / 4];
    for (const zone of plan.rowFrameZones) {
      for (const dx of grid(zone.rect.widthPx)) {
        for (const dy of grid(zone.rect.heightPx)) {
          const hit = hitTestRowFrameZone(plan, {
            xPx: zone.rect.xPx + dx,
            yPx: zone.rect.yPx + dy,
          });
          expect(hit?.lineId).toBe(zone.lineId);
          expect(hit?.rect).toEqual(zone.rect);
        }
      }
    }
  });

  it('детерминизм: повторный вызов на тех же входах — идентичные зоны (№14)', () => {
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
    expect(first.rowFrameZones).toEqual(second.rowFrameZones);
  });

  it('метка ручки текст-строки в правочном плане отсутствует (удалена целиком, правка 2026-12-05)', () => {
    const { plan } = buildDemoPlan();
    const kinds = new Set<string>(plan.primitives.map((primitive) => primitive.kind));
    expect(kinds.has('textRowHandleLabel')).toBe(false);
  });
});

describe('зоны захвата на узкой полосе: одна таб-строка на нескольких системах (Т2)', () => {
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

  it('зон ровно по числу систем; каждая — прямоугольник рамки своей системы', () => {
    const { entry, plan } = buildWidePlan();
    expect(plan.rowFrameZones).toHaveLength(entry.systems.length);
    // Независимый пересчёт рамок от примитивов плана: зона каждой системы —
    // её RowBandFramePrimitive байт-в-байт (новых измерений нет, №14).
    const frames = byKind(plan.primitives, 'rowBandFrame');
    expect(frames).toHaveLength(entry.systems.length);
    plan.rowFrameZones.forEach((zone, index) => {
      const frame = frames[index];
      expect(zone.lineId).toBe(entry.lineId);
      expect(zone.rect).toEqual({
        xPx: frame?.xPx,
        yPx: frame?.yPx,
        widthPx: frame?.widthPx,
        heightPx: frame?.heightPx,
      });
    });
  });

  it('зона второй и третьей систем отвечает захватом той же строки (контейнер один)', () => {
    const { entry, plan } = buildWidePlan();
    expect(entry.systems.length).toBeGreaterThanOrEqual(3);
    const lineZones = plan.rowFrameZones.filter((zone) => zone.lineId === entry.lineId);
    for (const systemIndex of [1, 2]) {
      const zone = lineZones[systemIndex];
      expect(zone).toBeDefined();
      const point = {
        xPx: (zone?.rect.xPx ?? 0) + (zone?.rect.widthPx ?? 0) / 2,
        yPx: (zone?.rect.yPx ?? 0) + (zone?.rect.heightPx ?? 0) / 2,
      };
      const hit = hitTestRowFrameZone(plan, point);
      expect(hit?.lineId).toBe(entry.lineId);
    }
  });

  it('многосистемная строка — ОДНА ячейка [docTop … heightPx]: зоны всех систем внутри, рамка системы 0 выступает над ячейкой ровно на padPx + digitHalf (ТЗ §11.3)', () => {
    const { plan } = buildWidePlan();
    const frames = byKind(plan.primitives, 'rowBandFrame');
    expect(frames.length).toBeGreaterThan(1);
    // Единственная строка ленты: её ячейка — весь документ ниже верхнего
    // отступа (№28, №7): таблица [docTop, heightPx].
    expect(plan.rowOffsetsPx).toHaveLength(2);
    expect(plan.rowOffsetsPx[0]).toBe(DOC_TOP_PX);
    expect(plan.rowOffsetsPx[plan.rowOffsetsPx.length - 1]).toBe(plan.heightPx);
    // Рамка-якорь системы 0 (минимум yPx среди рамок строки): у ПЕРВОЙ
    // строки ячейка начинается с верхнего отступа документа (№28), а рамка —
    // с верхнего пунктира, ниже ячейки ровно на padPx + digitGlyphHalfPx
    // (пунктир обнимает цифры верхней струны снаружи). Это задокументирован-
    // ный residual «таб-строка первой» (ТЗ §11.3) — фикстуры файла другие,
    // кроме этой, текст-первые, поэтому точный пин исключения — здесь.
    const anchorFrame = frames.reduce((min, frame) => (frame.yPx < min.yPx ? frame : min));
    // Минимум yPx — рамка первой системы: системы стекаются сверху вниз
    // (порядок рамок в примитивах = порядок единиц первого прохода, пинит
    // тест «рамка на каждую систему» пересчётом).
    expect(anchorFrame.lineId).toBe(plan.rowLineIds[0]);
    expect(anchorFrame.yPx).toBe(DOC_TOP_PX - FRAME_PAD_PX - DIGIT_HALF_PX);
    // Рамки остальных систем — ВНУТРИ ячейки (верх ≥ docTop, низ ≤ heightPx).
    for (const frame of frames) {
      if (frame === anchorFrame) {
        continue;
      }
      expect(frame.yPx).toBeGreaterThanOrEqual(DOC_TOP_PX);
      expect(frame.yPx + frame.heightPx).toBeLessThanOrEqual(plan.heightPx);
    }
    // Зоны всех систем — те же рамки: ВНУТРИ той же ячейки (захват в рамке
    // любой системы — контейнер одной и той же строки, ревизия 2 Т2); у
    // ПЕРВОЙ строки рамка-якорь выступает над ячейкой ровно на
    // padPx + digitHalf (residual §11.3, пиннут выше) — нижняя граница с ним.
    for (const zone of plan.rowFrameZones) {
      expect(zone.rect.yPx).toBeGreaterThanOrEqual(DOC_TOP_PX - FRAME_PAD_PX - DIGIT_HALF_PX);
      expect(zone.rect.yPx + zone.rect.heightPx).toBeLessThanOrEqual(plan.heightPx);
    }
  });
});

describe('зоны захвата и окно (№28/Т2): срез окна режет зоны как примитивы', () => {
  it('окно оставляет зоны только строк окна (все системы/члены), геометрию не трогает', () => {
    const { plan } = buildDemoPlan();
    const windowed = applyDrawWindow(plan, { firstRow: 1, lastRow: 3 });
    // Видимые id строки ряда (у полосы — id полосы) ПЛЮС члены (Т2а): зоны
    // несут id систем таб-строк и id членов полос.
    const visibleLineIds = new Set<string>();
    for (let index = 1; index <= 3; index += 1) {
      const rowId = plan.rowLineIds[index];
      if (rowId !== undefined) {
        visibleLineIds.add(rowId);
      }
      for (const memberId of plan.rowMemberIds[index] ?? []) {
        visibleLineIds.add(memberId);
      }
    }
    // Зоны строк окна — ровно все зоны этих строк: мульти-системная строка A
    // попадает в окно всеми зонами (по одной на систему), соседние строки —
    // ни одной.
    expect(windowed.rowFrameZones).toEqual(
      plan.rowFrameZones.filter((zone) => visibleLineIds.has(zone.lineId)),
    );
    const row1Zones = windowed.rowFrameZones.filter((zone) => zone.lineId === plan.rowLineIds[1]);
    expect(row1Zones.length).toBeGreaterThan(1); // строка A — 5 систем, все в окне
    expect(windowed.rowOffsetsPx).toEqual(plan.rowOffsetsPx);
    expect(windowed.rowLineIds).toEqual(plan.rowLineIds);
    expect(windowed.heightPx).toBe(plan.heightPx);
  });

  it('инвертированное окно — пустой срез зон', () => {
    const { plan } = buildDemoPlan();
    const sliced = applyDrawWindow(plan, { firstRow: 2, lastRow: 1 });
    expect(sliced.rowFrameZones).toEqual([]);
  });

  it('зона строки за окном не отвечает (как зоны тапа, №28)', () => {
    const { plan } = buildDemoPlan();
    const windowed = applyDrawWindow(plan, { firstRow: 2, lastRow: 4 });
    const zone0 = plan.rowFrameZones[0];
    if (zone0 === undefined) {
      throw new Error('в плане нет первой зоны захвата');
    }
    const point = {
      xPx: zone0.rect.xPx + zone0.rect.widthPx / 2,
      yPx: zone0.rect.yPx + zone0.rect.heightPx / 2,
    };
    expect(hitTestRowFrameZone(plan, point)?.lineId).toBe(zone0.lineId);
    expect(hitTestRowFrameZone(windowed, point)).toBeNull();
  });
});

describe('зоны захвата и режим ввода (№40): план чтения — без зон', () => {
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

  it('rowHandles: false — зон нет: пустой список, hitTestRowFrameZone отвечает null', () => {
    const readingPlan = buildReadingPlan();
    expect(readingPlan.rowFrameZones).toEqual([]);
    // Точка, отвечающая зоной в плане правки, в плане чтения — пустота:
    // без захвата (№40) зонам нечего активировать.
    const { plan } = buildDemoPlan();
    const zone = plan.rowFrameZones[0];
    if (zone === undefined) {
      throw new Error('в плане правки нет зон захвата');
    }
    const point = {
      xPx: zone.rect.xPx + zone.rect.widthPx / 2,
      yPx: zone.rect.yPx + zone.rect.heightPx / 2,
    };
    expect(hitTestRowFrameZone(plan, point)).not.toBeNull();
    expect(hitTestRowFrameZone(readingPlan, point)).toBeNull();
  });

  it('чтение меняет рамки: прочие примитивы, зоны тапов и таблицы строк идентичны', () => {
    const { plan } = buildDemoPlan();
    const readingPlan = buildReadingPlan();
    // В правке к контентным примитивам добавлен правочный аффорданс —
    // пунктирные рамки полос строк (rowBandFrame, ТЗ этапа 7 Т1) —
    // без них планы совпадают байт-в-байт.
    const editContentPrimitives = plan.primitives.filter(
      (primitive) => primitive.kind !== 'rowBandFrame',
    );
    // Правка действительно несёт рамки (фильтр ниже не пустой).
    expect(byKind(plan.primitives, 'rowBandFrame').length).toBeGreaterThan(0);
    expect(readingPlan.primitives).toEqual(editContentPrimitives);
    expect(readingPlan.hitZones).toEqual(plan.hitZones);
    expect(readingPlan.rowOffsetsPx).toEqual(plan.rowOffsetsPx);
    expect(readingPlan.rowLineIds).toEqual(plan.rowLineIds);
    expect(readingPlan.heightPx).toBe(plan.heightPx);
  });
});

describe('зона захвата и срез превью (Т2, №36)', () => {
  it('зона — hit-геометрия захвата; зоны не пересекаются с зонами тапа (№36, №5)', () => {
    const { plan } = buildDemoPlan();
    const firstZone = plan.rowFrameZones[0];
    if (firstZone === undefined) {
      throw new Error('демо-план сломан: нет зон захвата');
    }
    // Зона — чистая hit-геометрия лонг-тапа (Т2): точка в рамке отвечает
    // зоной той же строки.
    const point = {
      xPx: firstZone.rect.xPx + 1,
      yPx: firstZone.rect.yPx + firstZone.rect.heightPx / 2,
    };
    expect(hitTestRowFrameZone(plan, point)?.lineId).toBe(firstZone.lineId);
    // Совпадение «lineId:x:верх» означало бы, что зона сама стала зоной
    // тапа: зоны тапа строятся только от колонок (№5, №35) — совпадений
    // нет ни с чем.
    const zoneKeys = new Set(
      plan.rowFrameZones.map((zone) => `${zone.lineId}:${zone.rect.xPx}:${zone.rect.yPx}`),
    );
    for (const hitZone of plan.hitZones) {
      expect(zoneKeys.has(`${hitZone.target.lineId}:${hitZone.rect.xPx}:${hitZone.rect.yPx}`)).toBe(
        false,
      );
    }
  });

  it('превью захваченного контейнера: dragPreviewSliceOfPlan — окно одной строки, геометрия полная (№36, №28)', () => {
    const { plan } = buildDemoPlan();
    // Строка 0 демо-ленты — полоса текст-строк: срез берёт её одну.
    const rowSlice = dragPreviewSliceOfPlan(plan, 0);
    // Срез — ровно applyDrawWindow окна в одну строку (№28).
    const windowed = applyDrawWindow(plan, { firstRow: 0, lastRow: 0 });
    expect(rowSlice).toEqual(windowed);
    // Геометрия документа не режется (№28) — высота превью и таблицы полные.
    expect(rowSlice.heightPx).toBe(plan.heightPx);
    expect(rowSlice.rowOffsetsPx).toEqual(plan.rowOffsetsPx);
    expect(rowSlice.rowLineIds).toEqual(plan.rowLineIds);
  });
});

// ─── Метрика «полоса = рамка» (ТЗ этапа 7 §10 п.4) ─────────────────────────

describe('метрика «полоса = рамка»: стыки полос не проходят по чужой рамке (ТЗ этапа 7 §10 п.4)', () => {
  it('рамки не пересекают вертикальные границы ячеек rowOffsetsPx (метрика «0 из N»)', () => {
    const plan = buildTextPlusTabPlan();
    // Предпосылка метрики: обе рамки на месте (текст-строка + система таб-строки).
    const frames = byKind(plan.primitives, 'rowBandFrame');
    expect(frames).toHaveLength(2);
    // Инвариант (ТЗ этапа 7 §10 п.4): ни одна рамка не выходит за границы
    // своей ячейки rowOffsetsPx — тогда ни один стык соседних полос не
    // проходит по пунктиру чужой строки. Держится ревизией «рамка-якорь»
    // (§11.3): верх ячейки = верх рамки юнита — до неё рамка таб-строки
    // дотягивалась вверх на 18px (padPx + digitGlyphHalfPx над верхом полосы)
    // и стык 0/1 ложился ВНУТРИ её пунктира, как на скриншотах исследования.
    // Сообщение при падении — отчёт хелпера с числом пересечений и
    // координатами («1 из 2: рамка полосы 1 y=[…] выходит за полосу y=[…]:
    // вверх на 18.0px …») — формат отчёта превью §6, сравним с таблицей ТЗ.
    expect(describeBandFrameCrossings(plan)).toBe(`0 из ${frames.length}: пересечений нет`);
  });
});

// ─── ПИН-ПАРИТЕТ «верх ячейки = верх рамки» и зоны «СОЗДАТЬ» (§11.3) ───────

describe('ПИН-ПАРИТЕТ «верх ячейки = верх рамки» и зоны «СОЗДАТЬ» (ТЗ этапа 7 §11.3)', () => {
  /** Правочный план фикстуры (ручки+рамки) на стандартной цели расклада (№14). */
  function planOf(notebook: Notebook): NotebookDrawPlan {
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    return buildNotebookDrawPlan(notebook, layout, editPlanOptions);
  }

  /** План чтения той же фикстуры (rowHandles: false — №40): без рамок и ручек. */
  function readingPlanOf(notebook: Notebook): NotebookDrawPlan {
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    return buildNotebookDrawPlan(notebook, layout, { ...editPlanOptions, rowHandles: false });
  }

  /**Whitespace-фикстура дегенеративных входов (строка переноса из пустой строки). */
  function buildWhitespaceNotebook(): Notebook {
    const gen = createIdGenerator();
    const inserted = insertLine(emptyNotebookFixture(), createTextLine('  \n\t', gen), 0, gen);
    if (!inserted.ok) {
      throw new Error('фикстура сломана: вставка whitespace-строки отказала');
    }
    return inserted.value;
  }

  /**
   * Лента фикстур ПИН-ПАРИТЕТА: все сборки планов файла — demo (текст-первая,
   * 5 строк), «текст + таб·1» (§10/§11.3), синтетические ленты текст-строк
   * (5 и 55 строк), многосистемная таб-строка (ЕДИНСТВЕННАЯ таб-первая
   * фикстура — residual рамки 0), whitespace-строка и пустая тетрадь.
   */
  function buildParityFixtures(): { name: string; notebook: Notebook }[] {
    return [
      { name: 'demo (текст-первая, 5 строк)', notebook: demoNotebookFixture() },
      { name: 'текст + таб·1', notebook: buildTextPlusTabNotebook() },
      { name: 'лента текст-строк ×5', notebook: buildTextRowsNotebook(5) },
      { name: 'лента текст-строк ×55', notebook: buildTextRowsNotebook(55) },
      { name: 'многосистемная таб-строка (таб-первая)', notebook: wideLineNotebookFixture() },
      { name: 'whitespace-строка', notebook: buildWhitespaceNotebook() },
      { name: 'пустая тетрадь', notebook: emptyNotebookFixture() },
    ];
  }

  /**
   * Рамки РЯДА плана (Т2а): по id строки ряда — у полосы это рамки её
   * ЧЛЕНОВ (rowMemberIds), у таб-строки — рамки её систем.
   */
  function rowFramesOf(plan: NotebookDrawPlan, lineId: string): RowBandFramePrimitive[] {
    let rowIndex = plan.rowLineIds.indexOf(lineId);
    if (rowIndex === -1) {
      rowIndex = plan.rowMemberIds.findIndex((members) => members.includes(lineId));
    }
    if (rowIndex === -1) {
      throw new Error(`пин-паритет сломан: у строки ${lineId} нет ряда`);
    }
    const rowIds = new Set<string>([
      plan.rowLineIds[rowIndex] ?? '',
      ...(plan.rowMemberIds[rowIndex] ?? []),
    ]);
    return byKind(plan.primitives, 'rowBandFrame').filter((frame) => rowIds.has(frame.lineId));
  }

  /** Рамка-якорь строки: рамка её первого юнита — минимум yPx среди рамок ряда. */
  function anchorFrameOf(
    plan: NotebookDrawPlan,
    lineId: NotebookDrawPlan['rowLineIds'][number],
  ): RowBandFramePrimitive {
    const rowFrames = rowFramesOf(plan, lineId);
    const first = rowFrames[0];
    if (first === undefined) {
      throw new Error(`пин-паритет сломан: у строки ${lineId} нет ни одной рамки`);
    }
    return rowFrames.reduce((min, frame) => (frame.yPx < min.yPx ? frame : min));
  }

  /** Рамка строки с максимальным низом (юнит с самой низкой краевой зоной). */
  function lowestFrameOf(plan: NotebookDrawPlan, lineId: NotebookDrawPlan['rowLineIds'][number]) {
    const rowFrames = rowFramesOf(plan, lineId);
    const first = rowFrames[0];
    if (first === undefined) {
      throw new Error(`пин-паритет сломан: у строки ${lineId} нет ни одной рамки`);
    }
    return rowFrames.reduce((max, frame) =>
      frame.yPx + frame.heightPx > max.yPx + max.heightPx ? frame : max,
    );
  }

  /** Точка внутри прямоугольника (как contains hit-test'а: правый/низ — нет). */
  function rectContains(
    rect: { xPx: number; yPx: number; widthPx: number; heightPx: number },
    point: { xPx: number; yPx: number },
  ): boolean {
    return (
      point.xPx >= rect.xPx &&
      point.xPx < rect.xPx + rect.widthPx &&
      point.yPx >= rect.yPx &&
      point.yPx < rect.yPx + rect.heightPx
    );
  }

  it('ПИН-ПАРИТЕТ: верх каждой ячейки = верх рамки этой строки (точное равенство, все фикстуры файла)', () => {
    for (const { name, notebook } of buildParityFixtures()) {
      const plan = planOf(notebook);
      const frames = byKind(plan.primitives, 'rowBandFrame');
      if (plan.rowLineIds.length === 0) {
        // Пустая тетрадь: строк нет, рамок нет — таблица вырождена в [docTop].
        expect(frames).toHaveLength(0);
        expect(plan.rowOffsetsPx).toEqual([DOC_TOP_PX]);
        continue;
      }
      expect(frames.length).toBeGreaterThan(0);
      for (let index = 0; index < plan.rowLineIds.length; index += 1) {
        const lineId = plan.rowLineIds[index];
        const cellTop = plan.rowOffsetsPx[index];
        if (lineId === undefined || cellTop === undefined) {
          throw new Error(`фикстура «${name}» сломана: строка ${index} без границы ячейки`);
        }
        const anchor = anchorFrameOf(plan, lineId);
        if (index === 0) {
          // Первая строка: ячейка всегда от верхнего отступа документа (№28).
          expect(cellTop).toBe(DOC_TOP_PX);
          // Рамка-якорь первой строки: у текст-строки совпадает с ячейкой
          // (паддинг рамки сверху = textLinePaddingPx), у таб-строки
          // выступает над ячейкой ровно на padPx + digitGlyphHalfPx —
          // задокументированный residual §11.3 (зона над ней «СОЗДАТЬ»).
          const isBandRow = (plan.rowMemberIds[index] ?? []).length > 0;
          if (!isBandRow) {
            // Таб-строка: рамка выступает над ячейкой на padPx + digitHalf
            // (задокументированный residual §11.3).
            expect(anchor.yPx).toBe(cellTop - FRAME_PAD_PX - DIGIT_HALF_PX);
          } else {
            // Полоса текст-строк: верх рамки = верх ячейки.
            expect(anchor.yPx).toBe(cellTop);
          }
        } else {
          // САМ ПИН-ПАРИТЕТ: верх ячейки = верх рамки строки, в точности
          // (стык соседних ячеек проходит по верхнему пунктиру следующей
          // строки, ревизия «рамка-якорь» §11.3).
          expect(cellTop).toBe(anchor.yPx);
        }
      }
    }
  });

  it('зазоры ячеек ≥ minGapPx: хвост ячейки под нижним пунктиром — зона «СОЗДАТЬ» (все фикстуры)', () => {
    for (const { name, notebook } of buildParityFixtures()) {
      const plan = planOf(notebook);
      const frames = byKind(plan.primitives, 'rowBandFrame');
      for (let index = 0; index < plan.rowLineIds.length; index += 1) {
        const lineId = plan.rowLineIds[index];
        if (lineId === undefined) {
          throw new Error(`фикстура «${name}» сломана: строка ${index} без lineId`);
        }
        const lowest = lowestFrameOf(plan, lineId);
        const frameBottomPx = lowest.yPx + lowest.heightPx;
        // Низ ячейки (для последней строки — высота документа): хвост под
        // рамкой неотрицателен и отделён зазором ≥ minGapPx (стыков нет).
        const cellBottom = plan.rowOffsetsPx[index + 1] ?? plan.heightPx;
        expect(cellBottom).toBeGreaterThanOrEqual(frameBottomPx);
        expect(cellBottom - frameBottomPx).toBeGreaterThanOrEqual(FRAME_MIN_GAP_PX);
      }
      // И сами рамки (все юниты — включая системы одной строки) не
      // пересекаются и стоят с зазором ≥ minGapPx: обобщение рамочного
      // теста Т1 на все фикстуры файла.
      const sorted = [...frames].sort((a, b) => a.yPx - b.yPx);
      for (let i = 1; i < sorted.length; i += 1) {
        const prev = sorted[i - 1];
        const next = sorted[i];
        if (prev === undefined || next === undefined) {
          throw new Error('сортировка рамок сломана');
        }
        expect(next.yPx).toBeGreaterThanOrEqual(prev.yPx + prev.heightPx + FRAME_MIN_GAP_PX);
      }
    }
  });

  it('З1/Т4: видимый зазор между рамками соседних строк = minGapPx = 20px; все стыки ≥ minGapPx (все фикстуры)', () => {
    // Пин решения автора (сводный план шага 6 §2, 2026-12-13): зазор 20px,
    // механизм — поднятие константы темы без нового параметра.
    expect(FRAME_MIN_GAP_PX).toBe(20);

    // Синтетическая лента со всеми четырьмя типами стыков: точное равенство —
    // зоны доращиваются до 2·padPx + minGapPx, интерьерные паддинги рамок
    // = padPx ровно, видимый зазор = minGapPx (plan.ts, ревизия Т1 №2).
    const gen = createIdGenerator();
    let nb = must(insertLine(emptyNotebookFixture(), createTextLine('Разминка', gen), 0, gen));
    nb = must(insertLine(nb, createTabLine(6, gen), 1, gen));
    nb = must(insertLine(nb, createTabLine(6, gen), 2, gen));
    nb = must(insertLine(nb, createTextLine('Переход на A', gen), 3, gen));
    nb = must(
      insertLine(
        nb,
        createTextBand(
          [createTextLine('Проверь звучание', gen), createTextLine('Сустейн', gen)],
          gen,
        ),
        4,
        gen,
      ),
    );
    const plan = planOf(nb);
    const seamGaps: number[] = [];
    for (let i = 0; i + 1 < plan.rowLineIds.length; i += 1) {
      const upper = lowestFrameOf(plan, plan.rowLineIds[i] as EntityId);
      const lower = anchorFrameOf(plan, plan.rowLineIds[i + 1] as EntityId);
      seamGaps.push(lower.yPx - (upper.yPx + upper.heightPx));
    }
    expect(seamGaps).toHaveLength(4);
    for (const gap of seamGaps) {
      expect(gap).toBe(FRAME_MIN_GAP_PX);
    }
    // Типы стыков действительно все четыре (таб-ряд/полоса — по членам ряда:
    // у полосы rowMemberIds непуст, у таб-строки пуст).
    const kindOf = (lineId: EntityId) => {
      const index = plan.rowLineIds.indexOf(lineId);
      return index !== -1 && (plan.rowMemberIds[index] ?? []).length === 0 ? 'tab' : 'text';
    };
    const pairs = new Set(
      plan.rowLineIds
        .slice(0, -1)
        .map(
          (lineId, i) =>
            `${kindOf(lineId as EntityId)}→${kindOf(plan.rowLineIds[i + 1] as EntityId)}`,
        ),
    );
    expect([...pairs].sort()).toEqual(['tab→tab', 'tab→text', 'text→tab', 'text→text']);

    // Универсальность: на всех фикстурах файла любой стык ≥ minGapPx —
    // доращенные зоны дают ровно minGapPx, естественные широкие — больше.
    for (const { name, notebook } of buildParityFixtures()) {
      const planP = planOf(notebook);
      for (let i = 0; i + 1 < planP.rowLineIds.length; i += 1) {
        const upper = lowestFrameOf(planP, planP.rowLineIds[i] as EntityId);
        const lower = anchorFrameOf(planP, planP.rowLineIds[i + 1] as EntityId);
        const gap = lower.yPx - (upper.yPx + upper.heightPx);
        if (gap < FRAME_MIN_GAP_PX) {
          throw new Error(
            `фикстура «${name}»: стык ${i} зазор ${gap}px < minGapPx ${FRAME_MIN_GAP_PX}px`,
          );
        }
      }
    }
  });

  it('высота документа не изменилась (пин): heightPx = закрывающая граница таблицы на всех фикстурах', () => {
    for (const { notebook } of buildParityFixtures()) {
      const plan = planOf(notebook);
      // №28: последний офсет = высота документа; ревизия «рамка-якорь»
      // двигает только внутренние ГРАНИЦЫ ячеек, высоту не трогает.
      // Независимый пересчёт формулы высот (базовые слоты + доращивание
      // зон) пинит тест «рамка на каждую систему» в рамках Т1.
      expect(plan.heightPx).toBe(plan.rowOffsetsPx[plan.rowOffsetsPx.length - 1]);
    }
  });

  it('точки в «СОЗДАТЬ» не попадают ни в одну рамку и ни в одну hitZone (контракт Т2)', () => {
    for (const { name, notebook } of buildParityFixtures()) {
      const plan = planOf(notebook);
      if (plan.rowLineIds.length === 0) {
        continue;
      }
      const frames = byKind(plan.primitives, 'rowBandFrame');
      for (let index = 0; index < plan.rowLineIds.length; index += 1) {
        const lineId = plan.rowLineIds[index];
        if (lineId === undefined) {
          throw new Error(`фикстура «${name}» сломана: строка ${index} без lineId`);
        }
        const lowest = lowestFrameOf(plan, lineId);
        const frameBottomPx = lowest.yPx + lowest.heightPx;
        const cellBottom = plan.rowOffsetsPx[index + 1] ?? plan.heightPx;
        // Середина хвоста ячейки под нижним пунктиром (хвост ≥ minGapPx).
        const createPoint = {
          xPx: lowest.xPx + lowest.widthPx / 2,
          yPx: (frameBottomPx + cellBottom) / 2,
        };
        expect(createPoint.yPx).toBeGreaterThan(frameBottomPx);
        expect(createPoint.yPx).toBeLessThan(cellBottom);
        // Ни одна рамка документа не накрывает точку: пунктиры «не
        // дотягиваются» до соседей (захват по рамке — только своя строка).
        for (const frame of frames) {
          expect(rectContains(frame, createPoint)).toBe(false);
        }
        // Ни одна hitZone (тап в «СОЗДАТЬ» — отказ от выбора, №5) и ни
        // одна ручка: «СОЗДАТЬ» — вне полос захвата (контракт Т2 §11.3).
        expect(hitTestPlan(plan, createPoint)).toBeNull();
        expect(hitTestRowFrameZone(plan, createPoint)).toBeNull();
      }
      // Зона «СОЗДАТЬ» верха документа [0 … docTop): у текст-первых фикстур
      // рамка первой строки стоит на docTop — выше пунктира пусто. У
      // таб-первой фикстуры пунктир стоит ВЫШЕ docTop (residual §11.3,
      // пиннут точным равенством в ПИН-ПАРИТЕТЕ) — зону не проверяем.
      const firstLineId = plan.rowLineIds[0];
      if (firstLineId === undefined) {
        throw new Error(`фикстура «${name}» сломана: строка 0 без lineId`);
      }
      const firstAnchor = anchorFrameOf(plan, firstLineId);
      if (firstAnchor.yPx >= DOC_TOP_PX) {
        const abovePoint = {
          xPx: firstAnchor.xPx + firstAnchor.widthPx / 2,
          yPx: DOC_TOP_PX / 2,
        };
        for (const frame of frames) {
          expect(rectContains(frame, abovePoint)).toBe(false);
        }
        expect(hitTestPlan(plan, abovePoint)).toBeNull();
        expect(hitTestRowFrameZone(plan, abovePoint)).toBeNull();
      }
    }
  });

  it('окно, попавшее в зазор (СОЗДАТЬ), режет корректно: владеющая ячейка, таблица не режется', () => {
    const plan = buildTextPlusTabPlan();
    const firstLineId = plan.rowLineIds[0];
    if (firstLineId === undefined) {
      throw new Error('фикстура сломана: строка 0 без lineId');
    }
    // Зазор хвоста ячейки 0: [низ рамки текст-строки, верх рамки таб-строки).
    const textFrame = lowestFrameOf(plan, firstLineId);
    const cellBottom0 = plan.rowOffsetsPx[1] ?? plan.heightPx;
    const frameBottom0 = textFrame.yPx + textFrame.heightPx;
    const gapMidY = (frameBottom0 + cellBottom0) / 2;
    expect(gapMidY).toBeGreaterThan(frameBottom0);
    expect(gapMidY).toBeLessThan(cellBottom0);
    // Вьюпорт целиком внутри зазора, без запаса: окно = владеющая ячейка —
    // строка 0 (зазор принадлежит ячейке текст-строки, §11.3), соседняя
    // строка не прихватывается.
    const window = computeDrawWindow(plan.rowOffsetsPx, {
      scrollYPx: gapMidY - 1,
      viewportHeightPx: 2,
      marginPx: 0,
    });
    expect(window).toEqual({ firstRow: 0, lastRow: 0 });
    // Срез корректен: примитивы и зоны — ровно строки 0 (как явный срез),
    // таблица границ и высота — полные (№28).
    const sliced = applyDrawWindow(plan, window);
    const expected = applyDrawWindow(plan, { firstRow: 0, lastRow: 0 });
    expect(sliced).toEqual(expected);
    expect(sliced.primitives.length).toBeGreaterThan(0);
    expect(sliced.rowOffsetsPx).toEqual(plan.rowOffsetsPx);
    expect(sliced.heightPx).toBe(plan.heightPx);
    // Хвост ПОСЛЕДНЕЙ ячейки (краевая «СОЗДАТЬ» низа документа): вьюпорт у
    // низа документа — последняя строка, выше — ничего.
    const bottomWindow = computeDrawWindow(plan.rowOffsetsPx, {
      scrollYPx: plan.heightPx - 1,
      viewportHeightPx: 2,
      marginPx: 0,
    });
    expect(bottomWindow).toEqual({
      firstRow: plan.rowLineIds.length - 1,
      lastRow: plan.rowLineIds.length - 1,
    });
    expect(applyDrawWindow(plan, bottomWindow).rowOffsetsPx).toEqual(plan.rowOffsetsPx);
  });

  it('метрика «0 из N» (хелпер step_2) на всех фикстурах файла: ни один стык не по чужой рамке', () => {
    for (const { notebook } of buildParityFixtures()) {
      const plan = planOf(notebook);
      const frames = byKind(plan.primitives, 'rowBandFrame');
      if (frames.length === 0) {
        continue; // пустая тетрадь: рамок нет — метрика тривиальна
      }
      // Первая строка — таб (rowMemberIds пуст) или полоса: у таб-первой
      // фикстуры — задокументированный residual рамки 0.
      const firstIsBand = (plan.rowMemberIds[0] ?? []).length > 0;
      const crossings = bandFrameCrossings(plan);
      if (!firstIsBand) {
        // Таб-первая фикстура: единственное «пересечение» метрики —
        // задокументированный residual рамки 0 (выступ padPx + digitHalf
        // над docTop); это ВЕРХ документа, а не стык соседних полос —
        // между строками пересечений нет. Пинем residual точно.
        expect(crossings).toHaveLength(1);
        const only = crossings[0];
        if (only === undefined) {
          throw new Error('метрика сломана: пересечение без данных');
        }
        expect(only.bandIndex).toBe(0);
        expect(only.overTopPx).toBe(FRAME_PAD_PX + DIGIT_HALF_PX);
        expect(only.overBottomPx).toBe(0);
        continue;
      }
      // Текст-первая фикстура (и весь файл, кроме residual'а): инвариант
      // §10 п.4 в формате отчёта превью — «0 из N: пересечений нет».
      expect(crossings).toEqual([]);
      expect(describeBandFrameCrossings(plan)).toBe(`0 из ${frames.length}: пересечений нет`);
    }
  });

  it('зоны в границах ячеек, зоны не пересекаются: каждая точка зоны отвечает своей строкой', () => {
    for (const { notebook } of buildParityFixtures()) {
      const plan = planOf(notebook);
      const indexByLineId = new Map<string, number>();
      plan.rowLineIds.forEach((rowId, index) => {
        indexByLineId.set(rowId, index);
        for (const memberId of plan.rowMemberIds[index] ?? []) {
          indexByLineId.set(memberId, index);
        }
      });
      for (const zone of plan.rowFrameZones) {
        const index = indexByLineId.get(zone.lineId);
        if (index === undefined) {
          throw new Error('зона захвата без строки ленты');
        }
        // Границы ячейки ([верх рамки строки, верх рамки следующей), §11.3).
        const cellTop = plan.rowOffsetsPx[index];
        const cellBottom = plan.rowOffsetsPx[index + 1] ?? plan.heightPx;
        if (cellTop === undefined) {
          throw new Error('фикстура сломана: строка без границы ячейки');
        }
        // Зона — сама рамка: у ПЕРВОЙ строки ленты рамка-якорь выступает над
        // ячейкой ровно на padPx + digitHalf (задокументированный residual
        // §11.3, пиннут в ПИН-ПАРИТЕТЕ) — нижняя граница учитывает его.
        const zoneFloor = index === 0 ? cellTop - FRAME_PAD_PX - DIGIT_HALF_PX : cellTop;
        expect(zone.rect.yPx).toBeGreaterThanOrEqual(zoneFloor);
        expect(zone.rect.yPx + zone.rect.heightPx).toBeLessThanOrEqual(cellBottom);
      }
      // Сеточная выборка (как у демо-теста зон) на каждой фикстуре: точка
      // внутри зоны обязана отвечать зоной ТОЙ ЖЕ строки — зоны разных строк,
      // систем одной строки и членов полосы не пересекаются.
      const grid = (size: number): number[] => [0, size / 4, size / 2, (size * 3) / 4];
      for (const zone of plan.rowFrameZones) {
        for (const dx of grid(zone.rect.widthPx)) {
          for (const dy of grid(zone.rect.heightPx)) {
            const hit = hitTestRowFrameZone(plan, {
              xPx: zone.rect.xPx + dx,
              yPx: zone.rect.yPx + dy,
            });
            expect(hit?.lineId).toBe(zone.lineId);
            expect(hit?.rect).toEqual(zone.rect);
          }
        }
      }
    }
  });

  it('чтение (rowHandles: false) — без рамок и зон на всех фикстурах; таблица и высота не меняются', () => {
    for (const { name, notebook } of buildParityFixtures()) {
      const edit = planOf(notebook);
      const reading = readingPlanOf(notebook);
      // Гейт №40 единый для аффордансов правки: зон и рамок нет.
      expect(reading.rowFrameZones).toEqual([]);
      expect(byKind(reading.primitives, 'rowBandFrame')).toHaveLength(0);
      // Точка, отвечавшая зоной в правке, в чтении — пустота.
      const zone = edit.rowFrameZones[0];
      if (zone !== undefined) {
        const point = {
          xPx: zone.rect.xPx + zone.rect.widthPx / 2,
          yPx: zone.rect.yPx + zone.rect.heightPx / 2,
        };
        expect(hitTestRowFrameZone(edit, point)).not.toBeNull();
        expect(hitTestRowFrameZone(reading, point)).toBeNull();
      }
      // Геометрия не зависит от гейта: таблица границ (границы ячеек —
      // верхние пунктиры) и высота одинаковы в правке и чтении (№28).
      expect(reading.rowOffsetsPx).toEqual(edit.rowOffsetsPx);
      expect(reading.rowLineIds).toEqual(edit.rowLineIds);
      expect(reading.heightPx).toBe(edit.heightPx);
      // Пустая тетрадь ничего не содержит в обоих режимах.
      if (name === 'пустая тетрадь') {
        expect(reading.primitives).toEqual([]);
        expect(edit.primitives).toEqual([]);
      }
    }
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
    expect(frameXPx).toBe(45);
    expect(frameWidthPx).toBe(410);
    const stringLines = byKind(plan.primitives, 'stringLine');

    // Число: по одной рамке на каждую систему каждой таб-строки и по одной
    // на каждого ЧЛЕНА полос (Т2а: члены едут бок-о-бок в одной ячейке
    // ряда, у каждого своя рамка-сегмент; демо-лента: полоса, таб A,
    // полоса, таб B, полоса — все полосы-одиночки).
    const textRowCount = notebook.lines.reduce(
      (sum, line) => sum + (line.kind === 'text-band' ? line.lines.length : 0),
      0,
    );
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
    const units: { lineId: string; memberIds: string[]; top: number; bottom: number }[] = [];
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
            memberIds: [entry.lineId],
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
        // Полоса (Т2а): одна единица вертикали на полосу; перенос каждого
        // члена — по ширине ЕГО сегмента (доля × блок, клампы как в плане),
        // высота ячейки — по самому высокому члену. Рамки — по членам на
        // общей вертикали юнита.
        let accShare = 0;
        let maxRows = 0;
        for (const member of entry.members) {
          const lengthShare = Math.max(0, Math.min(member.length ?? 1, Math.max(0, 1 - accShare)));
          const rows = wrapTextLine(member.text, lengthShare * BLOCK_WIDTH_PX, fakeMeasurer);
          if (rows.length > maxRows) {
            maxRows = rows.length;
          }
          accShare += lengthShare;
        }
        const top = unitCursorPx + theme.textLinePaddingPx;
        units.push({
          lineId: entry.bandId,
          memberIds: entry.members.map((member) => member.lineId),
          top,
          bottom: top + maxRows * lineHeight,
        });
        unitCursorPx += maxRows * lineHeight + 2 * theme.textLinePaddingPx;
      }
    }
    // (2) Доращивание зон: дефицит до 2·padPx + minGapPx накапливается вниз;
    // нижняя краевая зона документа — до 2·padPx + minGapPx (З1/Т4: хвост
    // «СОЗДАТЬ» под последней рамкой ≥ minGapPx, тот же бюджет, что у
    // межстрочных зон).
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
    const docHeightPx = unitCursorPx + shiftAcc + Math.max(0, 2 * pad + minGap - baseBottomZonePx);
    // Высота документа не изменилась (пин, ТЗ этапа 7 §11.3): единственный
    // источник heightPx — формула «базовая сумма слотов + доращивание зон»;
    // ревизия «рамка-якорь» двигает только ГРАНИЦЫ ячеек (rowOffsetsPx),
    // высоту и арифметику слотов не трогает.
    expect(plan.heightPx).toBe(docHeightPx);
    // По одной рамке на каждого ЧЛЕНА полосы и на систему таб-строки (Т2а:
    // рамки членов — сегменты на общей вертикали юнита полосы).
    const expectedFrames = units.flatMap((unit) =>
      unit.memberIds.map((memberId) => ({ unit, memberId })),
    );
    expect(expectedFrames).toHaveLength(frames.length);
    let frameCursor = 0;
    units.forEach((unit, unitIndex) => {
      const top = unit.top + shifts[unitIndex];
      const bottom = unit.bottom + shifts[unitIndex];
      const zoneAbove =
        unitIndex === 0 ? top : top - (units[unitIndex - 1].bottom + shifts[unitIndex - 1]);
      const zoneBelow =
        unitIndex === units.length - 1
          ? docHeightPx - bottom
          : units[unitIndex + 1].top + shifts[unitIndex + 1] - bottom;
      const padTop =
        unitIndex === 0
          ? Math.min(pad, zoneAbove / 2)
          : Math.min(pad, Math.max((zoneAbove - minGap) / 2, 0));
      const padBottom =
        unitIndex === units.length - 1
          ? Math.min(pad, zoneBelow / 2)
          : Math.min(pad, Math.max((zoneBelow - minGap) / 2, 0));
      for (const memberId of unit.memberIds) {
        const frame = frames[frameCursor];
        frameCursor += 1;
        expect(frame).toBeDefined();
        if (frame === undefined) {
          return;
        }
        expect(frame.lineId).toBe(memberId);
        // Горизонталь — центральный блок (демо-полосы — одиночки: сегмент =
        // вся полоса), вертикаль — общая вертикаль юнита полосы.
        expect(frame.xPx).toBe(frameXPx);
        expect(frame.widthPx).toBe(frameWidthPx);
        // Вертикаль: пунктир СНАРУЖИ краевых элементов контента.
        expect(frame.yPx).toBe(top - padTop);
        expect(frame.heightPx).toBe(bottom - top + padTop + padBottom);
        // Контент гарантированно внутри рамки.
        expect(frame.yPx).toBeLessThanOrEqual(top);
        expect(frame.yPx + frame.heightPx).toBeGreaterThanOrEqual(bottom);
      }
      // Паддинг рамки — ровно padPx со всех сторон (зоны доращены планом).
      expect(padTop).toBe(pad);
      expect(padBottom).toBe(pad);
      // Зазор между рамками соседних единиц ≥ minGapPx (стыков нет).
      if (unitIndex > 0) {
        const prevFrameBottom = units[unitIndex - 1].bottom + shifts[unitIndex - 1] + pad;
        expect(top - padTop - prevFrameBottom).toBeGreaterThanOrEqual(minGap);
      }
    });

    // Единая горизонталь всех рамок документа (ТЗ этапа 7 Т1): и рамки
    // таб-систем, и рамки текст-строк несут одинаковые xPx и widthPx.
    expect(new Set(frames.map((frame) => frame.xPx))).toEqual(new Set([frameXPx]));
    expect(new Set(frames.map((frame) => frame.widthPx))).toEqual(new Set([frameWidthPx]));
    // Связка с полосой (центральный блок): зазор «пунктир → полоса» = padPx
    // ровно, слева (до левого края блока) и справа (от конца струн). Зоны
    // захвата = рамки (Т2) — их xPx совпадает с рамочным байт-в-байт.
    const airPx = pad;
    expect(airPx).toBe(12);
    expect(plan.rowFrameZones.length).toBeGreaterThan(0);
    for (const zone of plan.rowFrameZones) {
      expect(zone.rect.xPx).toBe(frameXPx);
    }
    for (const line of stringLines) {
      if (line.kind !== 'stringLine') {
        continue;
      }
      expect(frameXPx + frameWidthPx - (line.xPx + line.widthPx)).toBe(airPx);
    }

    // Рамка кладётся ПЕРЕД контентом своей строки (№14): порядок списка —
    // порядок отрисовки потребителя, пунктир ложится под систему/текст.
    const firstLineId = demoTextRowId(notebook, 0);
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
    const inserted = insertLine(emptyNotebookFixture(), createTextLine('Разминка', gen), 0, gen);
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

  it('ревизия по скриншоту: струна и стопка текстов — ВНУТРИ своей рамки (прежняя формула клала пунктир ПОД струну)', () => {
    const { plan } = buildDemoPlan();
    const frames = byKind(plan.primitives, 'rowBandFrame');
    expect(frames.length).toBeGreaterThan(0);
    const colTextTailPx = theme.fonts.columnText.fontSize;
    for (const primitive of plan.primitives) {
      if (primitive.kind !== 'stringLine' && primitive.kind !== 'columnText') {
        continue;
      }
      const bottomPx =
        primitive.kind === 'stringLine' ? primitive.yPx : primitive.yPx + colTextTailPx;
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
    const visibleIds = new Set<string>();
    for (let index = 2; index <= 4; index += 1) {
      const rowId = plan.rowLineIds[index];
      if (rowId !== undefined) {
        visibleIds.add(rowId);
      }
      // Рамки членов полосы (Т2а) несут СВОИ id — видимы вместе с рядом.
      for (const memberId of plan.rowMemberIds[index] ?? []) {
        visibleIds.add(memberId);
      }
    }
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
    // Ряд 0 — полоса-одиночка: рамка несёт id ЕЁ СТРОКИ (члена), а id полосы
    // живёт в rowLineIds (Т2а).
    const firstTextLineId = demoTextRowId(notebook, 0);
    expect(textFrames[0].lineId).toBe(firstTextLineId);
    const fullTextFrame = byKind(plan.primitives, 'rowBandFrame').find(
      (frame) => frame.lineId === firstTextLineId,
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
    // к полям: остаток центрирования блока в оси сокращается). Зона захвата
    // = рамка (Т2): rect зоны совпадает с примитивом рамки.
    const frame = frames[0];
    if (frame === undefined) {
      throw new Error('фикстура сломана: в плане нет рамки');
    }
    const frameZone = plan.rowFrameZones.find((candidate) => candidate.lineId === frame.lineId);
    if (frameZone === undefined) {
      throw new Error('фикстура сломана: у рамки нет зоны захвата');
    }
    expect(frameZone.rect.xPx).toBe(frame.xPx);
    expect(frameZone.rect.yPx).toBe(frame.yPx);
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
    // Контент прижат к левому краю оси: рамки и зоны захвата — на
    // contentInsetPx − padPx (вырожденный расклад — полоса зажата осью).
    const degenerateZone = plan.rowFrameZones[0];
    if (degenerateZone === undefined) {
      throw new Error('фикстура сломана: в плане нет зоны захвата');
    }
    expect(degenerateZone.rect.xPx).toBe(CONTENT_INSET_PX - FRAME_PAD_PX);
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
      theme.tuningLabelGapPx + advance + systemCapacity(target).stripWidthChars * advance;
    expect(bandPx).toBeLessThanOrEqual(
      360 - 2 * (theme.documentSidePaddingPx + theme.rowFrame.padPx),
    );
  });
});

// ─── (т) Подсветка выделенной строки (Т2а S2): selectionRowBandFrame ────────

describe('подсветка выделенной строки (Т2а S2): selectionRowBandFrame', () => {
  /** План 500 px с заданным выделением; остальные входы — стандартные. */
  function buildWithSelection(selection: SelectionTarget | undefined): NotebookDrawPlan {
    const notebook = demoNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    return buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      selection,
    });
  }

  /** Вторая строка демо-ленты — таб-строка A (фикстура [текст, таб A, …]). */
  function demoTabA(notebook: Notebook): TabLine {
    const tabA = notebook.lines[1];
    if (tabA === undefined || tabA.kind !== 'tab') {
      throw new Error('фикстура сломана: вторая строка ленты — не таб-строка');
    }
    return tabA;
  }

  it('у выделенной таб-строки подсветка на КАЖДУЮ рамку, геометрия = rowBandFrame', () => {
    const notebook = demoNotebookFixture();
    const tabA = demoTabA(notebook);
    const plan = buildWithSelection({ kind: 'lines', lineIds: [tabA.id] });
    const frames = byKind(plan.primitives, 'rowBandFrame').filter((f) => f.lineId === tabA.id);
    const highlights = byKind(plan.primitives, 'selectionRowBandFrame');
    expect(frames.length).toBeGreaterThan(0);
    expect(highlights.length).toBe(frames.length);
    for (const [index, frame] of frames.entries()) {
      const highlight = highlights[index];
      if (highlight === undefined) {
        throw new Error('тест сломан: подсветок меньше, чем рамок');
      }
      expect(highlight).toEqual({
        kind: 'selectionRowBandFrame',
        lineId: tabA.id,
        xPx: frame.xPx,
        yPx: frame.yPx,
        widthPx: frame.widthPx,
        heightPx: frame.heightPx,
      });
    }
  });

  it('подсветка в списке ПОСЛЕ рамки-родителя — рисуется поверх контента строки (№40)', () => {
    const notebook = demoNotebookFixture();
    const tabA = demoTabA(notebook);
    const plan = buildWithSelection({ kind: 'lines', lineIds: [tabA.id] });
    const frames = byKind(plan.primitives, 'rowBandFrame').filter((f) => f.lineId === tabA.id);
    const highlights = byKind(plan.primitives, 'selectionRowBandFrame');
    for (const [index, highlight] of highlights.entries()) {
      const frame = frames[index];
      if (frame === undefined) {
        throw new Error('тест сломан: рамок меньше, чем подсветок');
      }
      expect(plan.primitives.indexOf(highlight)).toBeGreaterThan(plan.primitives.indexOf(frame));
    }
  });

  it('текст-строка: ровно одна подсветка с геометрией её рамки, чужие строки чисты', () => {
    const notebook = demoNotebookFixture();
    const textId = demoTextRowId(notebook, 0);
    const plan = buildWithSelection({ kind: 'lines', lineIds: [textId] });
    const highlights = byKind(plan.primitives, 'selectionRowBandFrame');
    expect(highlights.length).toBe(1);
    const highlight = highlights[0];
    if (highlight === undefined) {
      throw new Error('тест сломан: подсветки нет');
    }
    const frame = byKind(plan.primitives, 'rowBandFrame').find((f) => f.lineId === textId);
    if (frame === undefined) {
      throw new Error('фикстура сломана: у текст-строки нет рамки');
    }
    expect(highlight).toEqual({
      kind: 'selectionRowBandFrame',
      lineId: textId,
      xPx: frame.xPx,
      yPx: frame.yPx,
      widthPx: frame.widthPx,
      heightPx: frame.heightPx,
    });
    expect(new Set(highlights.map((h) => h.lineId))).toEqual(new Set([textId]));
  });

  it('набор строк: подсвечены только члены набора (таб по системам + текст один)', () => {
    const notebook = demoNotebookFixture();
    const tabA = demoTabA(notebook);
    const textId = demoTextRowId(notebook, 0);
    const plan = buildWithSelection({ kind: 'lines', lineIds: [textId, tabA.id] });
    const highlighted = byKind(plan.primitives, 'selectionRowBandFrame').map((h) => h.lineId);
    const tabFrameCount = byKind(plan.primitives, 'rowBandFrame').filter(
      (f) => f.lineId === tabA.id,
    ).length;
    expect(highlighted.filter((id) => id === tabA.id).length).toBe(tabFrameCount);
    expect(highlighted.filter((id) => id === textId).length).toBe(1);
    expect(new Set(highlighted)).toEqual(new Set([tabA.id, textId]));
  });

  it('без выделения подсветок нет; повторный вызов даёт идентичный план (№14)', () => {
    expect(byKind(buildWithSelection(undefined).primitives, 'selectionRowBandFrame').length).toBe(
      0,
    );
    const notebook = demoNotebookFixture();
    const textId = demoTextRowId(notebook, 0);
    const selection: SelectionTarget = { kind: 'lines', lineIds: [textId] };
    const first = buildWithSelection(selection);
    const second = buildWithSelection(selection);
    expect(planKey(second.primitives)).toBe(planKey(first.primitives));
  });
});

// ─── Сегменты строк полос и ручки рёбер (Т2а §2, S7) ────────────────────────

describe('сегменты строк полос и ручки рёбер рамок (Т2а §2, S7)', () => {
  /** План правки по banded-фикстуре (одиночка + таб + пара 0.4/0.6). */
  function buildBandedPlan(options: { readonly rowHandles?: boolean } = {}): {
    plan: NotebookDrawPlan;
    soloId: EntityId;
    leftId: EntityId;
    rightId: EntityId;
  } {
    const notebook = bandedNotebookFixture();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
      rowHandles: options.rowHandles,
    });
    const solo = notebook.lines[0];
    const pair = notebook.lines[2];
    if (
      solo === undefined ||
      solo.kind !== 'text-band' ||
      pair === undefined ||
      pair.kind !== 'text-band'
    ) {
      throw new Error('фикстура сломана: ожидаем полосы-одиночку и пару');
    }
    return { plan, soloId: solo.lines[0].id, leftId: pair.lines[0].id, rightId: pair.lines[1].id };
  }

  /** Рамка строки по id. */
  function frameOf(plan: NotebookDrawPlan, lineId: EntityId): RowBandFramePrimitive {
    const frame = byKind(plan.primitives, 'rowBandFrame').find((f) => f.lineId === lineId);
    if (frame === undefined) {
      throw new Error(`рамка строки ${lineId} не найдена`);
    }
    return frame;
  }

  it('рамки членов пары: x/width по долям длины, ось и паддинг общие (Т2а §2)', () => {
    const { plan, leftId, rightId, soloId } = buildBandedPlan();
    const solo = frameOf(plan, soloId);
    // Ширина полной доли и ось выводятся из рамки-одиночки (вся ширина):
    // bandWidth = width − 2·pad, axis = x + pad — не хардкод геометрии.
    const bandWidthPx = solo.widthPx - 2 * FRAME_PAD_PX;
    const axisXPx = solo.xPx + FRAME_PAD_PX;
    const left = frameOf(plan, leftId);
    const right = frameOf(plan, rightId);
    expect(left.xPx).toBeCloseTo(axisXPx - FRAME_PAD_PX, 9);
    expect(left.widthPx).toBeCloseTo(0.4 * bandWidthPx + FRAME_PAD_PX, 9);
    expect(right.xPx).toBeCloseTo(axisXPx + 0.4 * bandWidthPx, 9);
    expect(right.widthPx).toBeCloseTo(0.6 * bandWidthPx + FRAME_PAD_PX, 9);
    // Внутренняя граница — одно физическое ребро (A4): правое ребро левой
    // и левое ребро правой — одна кромка (паддинг только у наружных сторон
    // полосы), пунктир совпадает с границей доли модели.
    expect(left.xPx + left.widthPx).toBeCloseTo(right.xPx, 9);
  });

  it('строка без поля length и строка с явной длиной 1: рамки совпадают (№14, §2)', () => {
    const { plan, soloId } = buildBandedPlan();
    // Тот же состав ленты (одиночка + таб + пара), но у одиночки поле length: 1.
    const gen = createIdGenerator();
    let nb = createNotebook('Явная единица', gen);
    const soloBand = createTextBand([createTextLine('Интро', gen, 1)], gen);
    nb = must(insertLine(nb, soloBand, 0, gen));
    nb = must(insertLine(nb, createTabLine(4, gen), 1, gen));
    const pair = createTextBand(
      [createTextLine('Левая', gen, 0.4), createTextLine('Правая', gen, 0.6)],
      gen,
    );
    nb = must(insertLine(nb, pair, 2, gen));
    const layout = layoutNotebook(nb, { widthChars: LAYOUT_WIDTH_CHARS });
    const explicit = buildNotebookDrawPlan(nb, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const implicit = frameOf(plan, soloId);
    const withField = frameOf(explicit, soloBand.lines[0].id);
    expect(withField.xPx).toBeCloseTo(implicit.xPx, 9);
    expect(withField.widthPx).toBeCloseTo(implicit.widthPx, 9);
    expect(withField.yPx).toBeCloseTo(implicit.yPx, 9);
  });

  it('зеркальная рамка (2026-12-12): при сумме долей < 1 правая кромка не за правым полем', () => {
    // «Правая скользящая» пары с воздухом: левую сжали до 0.3 (сумма 0.9,
    // воздух 0.1 справа). Правый паддинг последнего члена не выносит кромку
    // пунктира за кромку полной полосы: данные клампит домен (резолвер
    // «1 − офсет», ревизия 2026-12-12), рамка — производная тетради.
    const ids = buildBandedPlan();
    const solo = frameOf(ids.plan, ids.soloId);
    const bandWidthPx = solo.widthPx - 2 * FRAME_PAD_PX;
    const axisXPx = solo.xPx + FRAME_PAD_PX;
    const shrunkNb = must(resizeTextLine(bandedNotebookFixture(), ids.leftId, 0.3));
    const shrunkLayout = layoutNotebook(shrunkNb, { widthChars: LAYOUT_WIDTH_CHARS });
    const shrunkPlan = buildNotebookDrawPlan(shrunkNb, shrunkLayout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const soloShrunk = frameOf(shrunkPlan, ids.soloId);
    const right = frameOf(shrunkPlan, ids.rightId);
    expect(right.xPx).toBeCloseTo(axisXPx + 0.3 * bandWidthPx, 9);
    expect(right.widthPx).toBeCloseTo(0.6 * bandWidthPx + FRAME_PAD_PX, 9);
    const rightEdge = right.xPx + right.widthPx;
    expect(rightEdge).toBeCloseTo(axisXPx + 0.9 * bandWidthPx + FRAME_PAD_PX, 9);
    // Легальный максимум кромки — правый край ПОЛНОЙ рамки (рамка соло):
    // скользящая ровно на воздух (0.1 полосы) левее, не за ним.
    const fullEdge = soloShrunk.xPx + soloShrunk.widthPx;
    expect(rightEdge).toBeLessThan(fullEdge);
    expect(fullEdge - rightEdge).toBeCloseTo(0.1 * bandWidthPx, 9);

    // Пережилец удаления — полоса из одной строки с офсетом 0.5, длина 0.5
    // (растянут резолвером до упора «1 − офсет»): кромка пунктира РОВНО на
    // кромке полной полосы (рамки таб-строки) — правое поле страницы, не за ним.
    const gen = createIdGenerator();
    let survivorNb = createNotebook('Зеркало-рамка', gen);
    survivorNb = must(insertLine(survivorNb, createTabLine(4, gen), 0, gen));
    const survivor = { ...createTextLine('Пережилец', gen, 0.5), offset: 0.5 };
    survivorNb = must(insertLine(survivorNb, createTextBand([survivor], gen), 1, gen));
    const survivorLayout = layoutNotebook(survivorNb, { widthChars: LAYOUT_WIDTH_CHARS });
    const survivorPlan = buildNotebookDrawPlan(survivorNb, survivorLayout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const first = survivorNb.lines[0];
    const second = survivorNb.lines[1];
    if (
      first === undefined ||
      first.kind !== 'tab' ||
      second === undefined ||
      second.kind !== 'text-band'
    ) {
      throw new Error('фикстура сломана: ожидаем таб и полосу-пережильца');
    }
    const tabFrame = frameOf(survivorPlan, first.id);
    const survivorFrame = frameOf(survivorPlan, second.lines[0].id);
    const survivorBandWidthPx = tabFrame.widthPx - 2 * FRAME_PAD_PX;
    const survivorAxisPx = tabFrame.xPx + FRAME_PAD_PX;
    // Левый край без паддинга (офсет не у кромки документа) — на столбце.
    expect(survivorFrame.xPx).toBeCloseTo(survivorAxisPx + 0.5 * survivorBandWidthPx, 9);
    expect(survivorFrame.widthPx).toBeCloseTo(0.5 * survivorBandWidthPx + FRAME_PAD_PX, 9);
    // Кромка = правый край полной полосы, дальше пунктир не едет.
    expect(survivorFrame.xPx + survivorFrame.widthPx).toBeCloseTo(
      tabFrame.xPx + tabFrame.widthPx,
      9,
    );
  });

  it('defensive-кламп сегмента (чужой JSON): офсет+длина за краем не выносят кромку за ось', () => {
    // Модель такой член отклоняет (invalid-length, зеркальный кламп мутации),
    // но план обязан держать кромки независимо от источника JSON.
    const gen = createIdGenerator();
    let nb = createNotebook('Мусорный JSON', gen);
    nb = must(insertLine(nb, createTabLine(4, gen), 0, gen));
    const junk = { ...createTextLine('Мусор', gen, 1), offset: 0.5, length: 1 };
    const canon = { ...createTextLine('Канон', gen, 0.5), offset: 0.5 };
    nb = must(insertLine(nb, createTextBand([junk], gen), 1, gen));
    nb = must(insertLine(nb, createTextBand([canon], gen), 2, gen));
    const layout = layoutNotebook(nb, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(nb, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const first = nb.lines[0];
    if (first === undefined || first.kind !== 'tab') {
      throw new Error('фикстура сломана: ожидаем таб-строку');
    }
    const junkFrame = frameOf(
      plan,
      nb.lines[1]?.kind === 'text-band' ? nb.lines[1].lines[0].id : '',
    );
    const canonFrame = frameOf(
      plan,
      nb.lines[2]?.kind === 'text-band' ? nb.lines[2].lines[0].id : '',
    );
    // Кламп lengthShare до «1 − офсет»: рамка мусорного члена совпадает
    // с рамкой каноничного (0.5 + 0.5) — кромка на полной полосе, не за ней.
    expect(junkFrame.xPx).toBeCloseTo(canonFrame.xPx, 9);
    expect(junkFrame.widthPx).toBeCloseTo(canonFrame.widthPx, 9);
    const tabFrame = frameOf(plan, first.id);
    expect(junkFrame.xPx + junkFrame.widthPx).toBeCloseTo(tabFrame.xPx + tabFrame.widthPx, 9);
  });

  it('ручки рёбер: по одной на текст-строку, кромка = правый край сегмента', () => {
    const { plan, soloId, leftId, rightId } = buildBandedPlan();
    const zones = plan.resizeEdgeHandles;
    expect(zones.map((z) => z.lineId).sort()).toEqual([leftId, rightId, soloId].sort());
    const solo = frameOf(plan, soloId);
    const left = frameOf(plan, leftId);
    const right = frameOf(plan, rightId);
    const soloZone = zones.find((z) => z.lineId === soloId);
    const leftZone = zones.find((z) => z.lineId === leftId);
    const rightZone = zones.find((z) => z.lineId === rightId);
    if (soloZone === undefined || leftZone === undefined || rightZone === undefined) {
      throw new Error('зоны рёбер не все');
    }
    // Кромка = правый край рамки (пунктир): x = frame.x + frame.width.
    expect(soloZone.xPx).toBeCloseTo(solo.xPx + solo.widthPx, 9);
    expect(leftZone.xPx).toBeCloseTo(left.xPx + left.widthPx, 9);
    expect(rightZone.xPx).toBeCloseTo(right.xPx + right.widthPx, 9);
    // Вертикаль зоны = рамка строки.
    expect(soloZone.yPx).toBe(solo.yPx);
    expect(soloZone.heightPx).toBe(solo.heightPx);
    // Геометрия сегмента — вход резолвера: старт на оси, ширина полной доли.
    const bandWidthPx = solo.widthPx - 2 * FRAME_PAD_PX;
    const axisXPx = solo.xPx + FRAME_PAD_PX;
    expect(soloZone.startPx).toBeCloseTo(axisXPx, 9);
    expect(leftZone.startPx).toBeCloseTo(axisXPx, 9);
    expect(rightZone.startPx).toBeCloseTo(axisXPx + 0.4 * bandWidthPx, 9);
    expect(soloZone.bandWidthPx).toBeCloseTo(bandWidthPx, 9);
    expect(leftZone.bandWidthPx).toBeCloseTo(bandWidthPx, 9);
    // Ось набора в зоне — вход клампа «край документа» резолвера (офсет
    // считается от оси, не от левого края документа; регрессия 2026-12-13).
    expect(soloZone.axisPx).toBeCloseTo(axisXPx, 9);
    expect(rightZone.axisPx).toBeCloseTo(axisXPx, 9);
  });

  it('внутренняя граница пары — одно физическое ребро: ручка левого соседа (A4)', () => {
    const { plan, leftId, rightId } = buildBandedPlan();
    const right = frameOf(plan, rightId);
    const leftZone = plan.resizeEdgeHandles.find((z) => z.lineId === leftId);
    if (leftZone === undefined) {
      throw new Error('зона левой не найдена');
    }
    // Ручка левой стоит ровно на общей кромке стыка (рамка правой начинается
    // там же — одно физическое ребро, A4): драг кромки меняет длину ЛЕВОЙ
    // (правая скользит).
    expect(leftZone.xPx).toBeCloseTo(right.xPx, 9);
    // Правая собственной ЛЕВОЙ зоны не имеет — зон с lineId правой ровно одна.
    expect(plan.resizeEdgeHandles.filter((z) => z.lineId === rightId)).toHaveLength(1);
  });

  it('план чтения (rowHandles: false) рёбра не несёт (№40)', () => {
    const { plan } = buildBandedPlan({ rowHandles: false });
    expect(plan.resizeEdgeHandles).toEqual([]);
  });

  it('срез окна режет зоны по lineId вместе с примитивами (№28)', () => {
    const { plan, leftId, rightId, soloId } = buildBandedPlan();
    // Ряды резолвятся по ЧЛЕНАМ полос (Т2а: ряд полосы — одна ячейка, id
    // полосы в rowLineIds, члены в rowMemberIds).
    const soloRow = plan.rowMemberIds.findIndex((members) => members.includes(soloId));
    const sliced = applyDrawWindow(plan, { firstRow: soloRow, lastRow: soloRow });
    expect(sliced.resizeEdgeHandles.map((z) => z.lineId)).toEqual([soloId]);
    const pairFirstRow = plan.rowMemberIds.findIndex((members) => members.includes(leftId));
    const pairSlice = applyDrawWindow(plan, {
      firstRow: pairFirstRow,
      lastRow: pairFirstRow,
    });
    expect(pairSlice.resizeEdgeHandles.map((z) => z.lineId)).toEqual([leftId, rightId]);
  });

  it('A4-превью: пере-сборка плана по новой длине левой — рамка левой уже, правая скользит с той же шириной', () => {
    const { plan, soloId, leftId, rightId } = buildBandedPlan();
    const notebook = bandedNotebookFixture();
    const pair = notebook.lines[2];
    if (pair === undefined || pair.kind !== 'text-band') {
      throw new Error('фикстура сломана');
    }
    const resized = must(resizeTextLine(notebook, leftId, 0.3));
    const layout = layoutNotebook(resized, { widthChars: LAYOUT_WIDTH_CHARS });
    const previewPlan = buildNotebookDrawPlan(resized, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const rightBefore = frameOf(plan, rightId);
    const leftAfter = frameOf(previewPlan, leftId);
    const rightAfter = frameOf(previewPlan, rightId);
    // Левая сузилась: 0.4 → 0.3 доли полосы. Ширина полной доли — из рамки
    // одиночки (вся ширина): width − 2·pad.
    const soloFrame = frameOf(plan, soloId);
    const bandWidthPx = soloFrame.widthPx - 2 * FRAME_PAD_PX;
    expect(leftAfter.widthPx).toBeCloseTo(0.3 * bandWidthPx + FRAME_PAD_PX, 9);
    // Правая примыкает к новой кромке левой (одно ребро на стыке, A4) с той же шириной.
    expect(rightAfter.xPx).toBeCloseTo(leftAfter.xPx + leftAfter.widthPx, 9);
    expect(rightAfter.widthPx).toBeCloseTo(rightBefore.widthPx, 9);
    // Ручка правого ребра левой следует за пальцем-кромкой.
    const zone = previewPlan.resizeEdgeHandles.find((z) => z.lineId === leftId);
    expect(zone?.xPx).toBeCloseTo(leftAfter.xPx + leftAfter.widthPx, 9);
    // И детерминизм превью (№14): повторная сборка — идентичные зоны.
    const again = buildNotebookDrawPlan(
      resized,
      layoutNotebook(resized, { widthChars: LAYOUT_WIDTH_CHARS }),
      {
        theme,
        advancePx: ADVANCE_PX,
        widthPx: WIDTH_PX,
        measurer: fakeMeasurer,
      },
    );
    expect(JSON.stringify(again.resizeEdgeHandles)).toBe(
      JSON.stringify(previewPlan.resizeEdgeHandles),
    );
  });
});

// ─── minRows: рамка не ниже сохранённого минимума (правка 2026-12-06) ───────

describe('текст-строка с minRows: рамка = max(перенос, minRows)', () => {
  /** Полоса-одиночка с заданным minRows и коротким контентом (1 строка). */
  function minRowsNotebook(minRows: number): Notebook {
    const base = emptyNotebookFixture();
    return {
      ...base,
      lines: [
        {
          kind: 'text-band',
          id: 'b-min',
          lines: [{ kind: 'text', id: 'l-min', text: 'Короткий', minRows }],
        },
      ],
    };
  }
  it('minRows 2 при однострочном контенте: рамка в 2 строки, строк текста — 1', () => {
    const notebook = minRowsNotebook(2);
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const rows = byKind(plan.primitives, 'textRow').filter((p) => p.lineId === 'l-min');
    expect(rows).toHaveLength(1);
    const frames = byKind(plan.primitives, 'rowBandFrame').filter((f) => f.lineId === 'l-min');
    expect(frames).toHaveLength(1);
    expect(frames[0].heightPx).toBe(
      2 * theme.fonts.textLine.lineHeight + 2 * theme.textLinePaddingPx,
    );
  });
  it('minRows 1: рамка обычная однострочная (поле не влияет)', () => {
    const notebook = minRowsNotebook(1);
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const frames = byKind(plan.primitives, 'rowBandFrame').filter((f) => f.lineId === 'l-min');
    expect(frames[0].heightPx).toBe(
      1 * theme.fonts.textLine.lineHeight + 2 * theme.textLinePaddingPx,
    );
  });
});

// ─── minRows в полосе: два прохода согласованы (баг устройства 2026-12-13) ──
// Полоса, у которой члена с minRows больше строк переноса (после split+
// удаления высокого соседа: пережилец пустой с minRows=2), обязана считать
// высоту ЯЧЕЙКИ в обоих проходах одинаково: рамки — первый проход
// (max(перенос, minRows)), контент/курсор — основной. Расхождение сдвигало
// текст всех последующих строк ВВЕРХ относительно их рамок (текст «Movin»
// уезжал в рамку полосы).

describe('полоса с членом minRows>переноса: текст последующих строк на своих рамках', () => {
  /**
   * Состояние ПОСЛЕ split+удаления высокого соседа (баг устройства
   * 2026-12-13): в полосе остался один ПУСТОЙ член с minRows=2 — первый
   * проход держит рамку 2 строки, основной считал высоту ячейки по
   * переносу (1 строка) и поднимал весь последующий контент.
   */
  function bandMinRowsNotebook(): Notebook {
    const base = emptyNotebookFixture();
    return {
      ...base,
      lines: [
        {
          kind: 'text-band',
          id: 'b-mr',
          lines: [{ kind: 'text', id: 'l-right', text: '', length: 0.5, offset: 0.5, minRows: 2 }],
        },
        {
          kind: 'text-band',
          id: 'b-follow',
          lines: [{ kind: 'text', id: 'l-follow', text: 'Movin' }],
        },
      ],
    };
  }
  it('рамка полосы держит minRows=2 (первый проход: max(перенос, minRows))', () => {
    const notebook = bandMinRowsNotebook();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const frames = byKind(plan.primitives, 'rowBandFrame').filter((f) => f.lineId === 'l-right');
    expect(frames).toHaveLength(1);
    expect(frames[0].heightPx).toBe(
      2 * theme.fonts.textLine.lineHeight + 2 * theme.textLinePaddingPx,
    );
  });
  it('текст строки ПОД полосой сидит на СВОЕЙ рамке, а не в рамке полосы', () => {
    const notebook = bandMinRowsNotebook();
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const frames = byKind(plan.primitives, 'rowBandFrame');
    const followFrame = frames.find((f) => f.lineId === 'l-follow');
    const bandFrame = frames.find((f) => f.lineId === 'l-right');
    if (followFrame === undefined || bandFrame === undefined) {
      throw new Error('рамки полосы или следующей строки не найдены в плане');
    }
    const followRows = byKind(plan.primitives, 'textRow').filter((p) => p.lineId === 'l-follow');
    expect(followRows).toHaveLength(1);
    // Инвариант «рамка-якорь» (№28): y текста внутренней строки = верх ЕЁ
    // рамки + паддинг — первый и основной проходы считают одну высоту полосы.
    expect(followRows[0].yPx).toBe(followFrame.yPx + theme.textLinePaddingPx);
    // Текст не заезжает в рамку полосы (на устройстве уезжал ровно туда).
    expect(followRows[0].yPx).toBeGreaterThanOrEqual(bandFrame.yPx + bandFrame.heightPx);
  });
});

// ─── offset: рамка члена на его столбце (правка «удаление без сдвига») ─────

describe('текст-строка с offset: рамка на правой половине без сдвига влево', () => {
  function offsetNotebook(): Notebook {
    const base = emptyNotebookFixture();
    return {
      ...base,
      lines: [
        {
          kind: 'text-band',
          id: 'b-off',
          lines: [{ kind: 'text', id: 'l-off', text: 'Tg', length: 0.5, offset: 0.5 }],
        },
      ],
    };
  }
  it('одиночка с offset=½ и длиной ½: рамка на полполосы правее такой же без offset', () => {
    const base = emptyNotebookFixture();
    const without: Notebook = {
      ...base,
      lines: [
        {
          kind: 'text-band',
          id: 'b-plain',
          lines: [{ kind: 'text', id: 'l-plain', text: 'Tg', length: 0.5 }],
        },
      ],
    };
    const planOf = (nb: Notebook) =>
      buildNotebookDrawPlan(nb, layoutNotebook(nb, { widthChars: LAYOUT_WIDTH_CHARS }), {
        theme,
        advancePx: ADVANCE_PX,
        widthPx: WIDTH_PX,
        measurer: fakeMeasurer,
      });
    const frameOf = (plan: ReturnType<typeof planOf>, id: string) =>
      byKind(plan.primitives, 'rowBandFrame').filter((f) => f.lineId === id)[0];
    const withF = frameOf(planOf(offsetNotebook()), 'l-off');
    const withoutF = frameOf(planOf(without), 'l-plain');
    if (withF === undefined || withoutF === undefined) {
      throw new Error('тест сломан: рамка не найдена');
    }
    // Калибровка по полосе ПОЛНОЙ ширины (длина 1): её рамка = вся полоса
    // ± паддинги → ширина полосы bw = ширина рамки − 2·pad. Сдвиг рамки
    // члена с offset=½ = ровно bw/2.
    const fullBase = emptyNotebookFixture();
    const full: Notebook = {
      ...fullBase,
      lines: [
        {
          kind: 'text-band',
          id: 'b-full',
          lines: [{ kind: 'text', id: 'l-full', text: 'Tg' }],
        },
      ],
    };
    const fullF = frameOf(planOf(full), 'l-full');
    if (fullF === undefined || withoutF === undefined) {
      throw new Error('тест сломан: рамки не найдены');
    }
    // Паддинг рамки по горизонтали выводится ИЗ ИЗМЕРЕНИЙ (полная полоса
    // = bw + 2·pad, половина = bw/2 + 2·pad → pad = without − full/2):
    // тест не зависит от константы темы.
    const halfPad = withoutF.widthPx - fullF.widthPx / 2;
    const bandWidth = fullF.widthPx - 2 * halfPad;
    expect(withF.xPx - withoutF.xPx).toBeCloseTo(bandWidth / 2, 6);
    expect(withF.widthPx).toBeCloseTo(withoutF.widthPx, 6);
  });
  it('член без offset пакуется влево (прежняя упаковка, старые JSON)', () => {
    const base = emptyNotebookFixture();
    const notebook: Notebook = {
      ...base,
      lines: [
        {
          kind: 'text-band',
          id: 'b-off2',
          lines: [{ kind: 'text', id: 'l-off2', text: 'Tg', length: 0.5 }],
        },
      ],
    };
    const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
    const plan = buildNotebookDrawPlan(notebook, layout, {
      theme,
      advancePx: ADVANCE_PX,
      widthPx: WIDTH_PX,
      measurer: fakeMeasurer,
    });
    const frames = byKind(plan.primitives, 'rowBandFrame').filter((f) => f.lineId === 'l-off2');
    expect(frames[0].xPx).toBeLessThan(frames[0].widthPx); // у левого края полосы
  });
  it('пережилец после удаления левого: левое ребро точно на столбце ½ — одна вертикаль с внутренней границей целой пары (ревизия «граница на столбце»)', () => {
    // Тетрадь С таб-строкой: у text-only рамок бокового паддинга нет
    // (framePadXPx = 0) и сдвиг «паддинг левее столбца» невоспроизводим.
    // Пайплайн пользователя: целая пара ½+½ (эталон столбца) + вторая пара,
    // у которой deleteLines удалил левого → пережилец с offset ½.
    const base = bandedNotebookFixture();
    const withPair2: Notebook = {
      ...base,
      lines: [
        ...base.lines,
        {
          kind: 'text-band',
          id: 'b-ref',
          lines: [
            { kind: 'text', id: 'ref-left', text: 'Л', length: 0.5 },
            { kind: 'text', id: 'ref-right', text: '', length: 0.5 },
          ],
        },
        {
          kind: 'text-band',
          id: 'b2',
          lines: [
            { kind: 'text', id: 'q-left', text: 'Л2', length: 0.5 },
            { kind: 'text', id: 'q-right', text: 'П2', length: 0.5 },
          ],
        },
      ],
    };
    const deleted = deleteLines(withPair2, ['q-left']);
    if (!deleted.ok) {
      throw new Error(`фикстура сломана: delete отказал: ${deleted.error.message}`);
    }
    const plan = buildNotebookDrawPlan(
      deleted.value,
      layoutNotebook(deleted.value, { widthChars: LAYOUT_WIDTH_CHARS }),
      { theme, advancePx: ADVANCE_PX, widthPx: WIDTH_PX, measurer: fakeMeasurer },
    );
    const frameOfId = (id: EntityId): RowBandFramePrimitive => {
      const frame = byKind(plan.primitives, 'rowBandFrame').find((f) => f.lineId === id);
      if (frame === undefined) {
        throw new Error(`рамка строки ${id} не найдена`);
      }
      return frame;
    };
    const refLeft = frameOfId('ref-left');
    const refRight = frameOfId('ref-right');
    const solo = frameOfId('q-right');
    // ГЛАВНЫЙ пин бага 2026-12-12: левое ребро пережильца — ровно столбец ½,
    // та же вертикаль, что внутренняя граница целой пары (прежде рамка
    // уезжала на padPx левее: паддинг держал «первый член полосы»).
    expect(solo.xPx).toBeCloseTo(refRight.xPx, 9);
    expect(solo.xPx).toBeCloseTo(refLeft.xPx + refLeft.widthPx, 9);
    // Правое ребро пережильца — на правой кромке документа, как у полосы.
    expect(solo.xPx + solo.widthPx).toBeCloseTo(refRight.xPx + refRight.widthPx, 9);
    // Пережилец несёт паддинг только на правой (наружной) стороне.
    const bandWidthPx = (refLeft.widthPx - FRAME_PAD_PX) * 2;
    expect(solo.widthPx).toBeCloseTo(bandWidthPx / 2 + FRAME_PAD_PX, 9);
  });
  it('сумма долей < 1: правая скользящая строго внутри правого предела, зазор до края (ревизия 2026-12-12)', () => {
    // Пайплайн пользователя: у пары сжали левую до 0.4 — правая (0.5)
    // скользит влево, сумма 0.9 < 1, справа воздух. Рамка правой НЕ должна
    // пересечь правый предел документа (рамку полосы полной ширины) —
    // правый паддинг последнего члена не выталкивает её за край.
    const base = bandedNotebookFixture();
    const notebook: Notebook = {
      ...base,
      lines: [
        ...base.lines,
        {
          kind: 'text-band',
          id: 'b-slide',
          lines: [
            { kind: 'text', id: 'slide-left', text: 'Л', length: 0.4 },
            { kind: 'text', id: 'slide-right', text: 'П', length: 0.5 },
          ],
        },
        {
          kind: 'text-band',
          id: 'b-limit',
          lines: [{ kind: 'text', id: 'limit-full', text: 'F' }],
        },
      ],
    };
    const plan = buildNotebookDrawPlan(
      notebook,
      layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS }),
      { theme, advancePx: ADVANCE_PX, widthPx: WIDTH_PX, measurer: fakeMeasurer },
    );
    const frameOfId = (id: EntityId): RowBandFramePrimitive => {
      const frame = byKind(plan.primitives, 'rowBandFrame').find((f) => f.lineId === id);
      if (frame === undefined) {
        throw new Error(`рамка строки ${id} не найдена`);
      }
      return frame;
    };
    const left = frameOfId('slide-left');
    const right = frameOfId('slide-right');
    const full = frameOfId('limit-full');
    // Калибровка по полосе полной ширины: ось набора и ширина полосы.
    const axisXPx = full.xPx + FRAME_PAD_PX;
    const bandWidthPx = full.widthPx - 2 * FRAME_PAD_PX;
    // Внутренняя граница пары — одна вертикаль на 0.4 полосы: правое ребро
    // левой (без паддинга) = левое ребро правой (офсет, без паддинга).
    const innerXPx = axisXPx + 0.4 * bandWidthPx;
    expect(left.xPx).toBeCloseTo(axisXPx - FRAME_PAD_PX, 9); // левый член у оси
    expect(left.xPx + left.widthPx).toBeCloseTo(innerXPx, 9);
    expect(right.xPx).toBeCloseTo(innerXPx, 9);
    // Правая скользящая: правое ребро = (0.4 + 0.5) полосы + правый
    // (наружный) паддинг — СТРОГО внутри рамки полосы полной ширины.
    const rightEdgeXPx = right.xPx + right.widthPx;
    expect(rightEdgeXPx).toBeCloseTo(axisXPx + 0.9 * bandWidthPx + FRAME_PAD_PX, 9);
    expect(rightEdgeXPx).toBeLessThan(full.xPx + full.widthPx);
    // Зазор до предела видим: (1 − 0.9)·полоса − паддинг > 0.
    expect(full.xPx + full.widthPx - rightEdgeXPx).toBeGreaterThan(0);
    // Ширина правой: своя доля + правый паддинг, левого паддинга нет.
    expect(right.widthPx).toBeCloseTo(0.5 * bandWidthPx + FRAME_PAD_PX, 9);
  });
});
