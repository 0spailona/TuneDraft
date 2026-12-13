// Приёмочная сюита этапа 6 (№34, КАРТА этап 6): длинный документ с
// чередованием таб-/текст-строк (longDocumentFixture — 55 строк, ниже лимита
// текстуры) прогоняет приёмочные критерии КАРТЫ headless — через тот же
// конвейер, что и экран: план (Infrastructure) → таблицы строк → чистые
// решения жестов (Application) → applyIntent (мутация + undo + карман).
// Сюита живёт на Entry-уровне (components/), потому что собирает все слои
// сразу: import/no-restricted-paths запрещает кросс-слойные импорты внутри
// src/** (зоны R2/R3), Entry-клей вправе видеть их все (ADR-0006/0007).
// Скролл-окно №28: срез сокращает примитивы и ручки, полная высота и таблицы
// строк сохраняются; drag обоих типов — ровно одна мутация move-line;
// корзина — один delete-line, возврат только «Отменить»; «Удалить выбранное»
// — такт каскадом №19 с целыми соседями / вся строка deleteLine; позиционная
// вставка лонг-тапа — между соседними строками.

import { applyIntent, initialEditorState } from '../../../src/application/editing/controller';
import {
  isRibbonTrashHit,
  resolveDeletionIntent,
  resolveRibbonDrop,
  resolveRibbonInsertPosition,
} from '../../../src/application/editing/ribbon-gestures';
import type { RibbonGeometry } from '../../../src/application/editing/ribbon-gestures';
import type {
  ColumnRangeSelection,
  EditorIntent,
  EditorState,
  PocketWriter,
} from '../../../src/application/editing/types';
import { layoutNotebook } from '../../../src/domain/layout-engine';
import {
  longDocumentFixture,
  LONG_DOCUMENT_ROW_COUNT,
  LONG_DOCUMENT_TAB_ROW_COUNT,
} from '../../../src/domain/tabulature/fixtures';
import { createIdGenerator } from '../../../src/domain/tabulature/ids';
import { validateNotebook } from '../../../src/domain/tabulature/model';
import type { Notebook, TabLine } from '../../../src/domain/tabulature/types';
import {
  applyDrawWindow,
  buildNotebookDrawPlan,
  computeDrawWindow,
} from '../../../src/infrastructure/rendering/plan';
import type {
  NotebookDrawPlan,
  TextLineMeasurer,
} from '../../../src/infrastructure/rendering/plan';
import {
  canvasTextureHeightWarning,
  MAX_CANVAS_TEXTURE_HEIGHT_PX,
} from '../../../src/infrastructure/rendering/texture-limit';
import { theme } from '../../../src/infrastructure/rendering/theme';

// ─── Помощники ──────────────────────────────────────────────────────────────

/** Фейк-measurer: детерминированный, 10 px за символ (конвенция plan.test). */
const fakeMeasurer: TextLineMeasurer = {
  measureTextWidthPx: (text) => text.length * 10,
};
const ADVANCE_PX = 10;
const LAYOUT_WIDTH_CHARS = 50;
const WIDTH_PX = 500;
/** Высота вьюпорта скролла для окна (№28), px. */
const VIEWPORT_HEIGHT_PX = 800;
/** Density 2.0 — эталон приёмки КАРТЫ (~65 строк в лимите 8192 физ. px). */
const DENSITY = 2;

/** Тетрадь-фикстура + общий генератор id (R6: правка продолжает нумерацию). */
function buildDocument(): { gen: ReturnType<typeof createIdGenerator>; notebook: Notebook } {
  const gen = createIdGenerator();
  return { gen, notebook: longDocumentFixture(gen) };
}

/** Полный план по фикстуре — те же шаги, что делает NotebookCanvas (№28). */
function buildPlan(notebook: Notebook): NotebookDrawPlan {
  const layout = layoutNotebook(notebook, { widthChars: LAYOUT_WIDTH_CHARS });
  return buildNotebookDrawPlan(notebook, layout, {
    theme,
    advancePx: ADVANCE_PX,
    widthPx: WIDTH_PX,
    measurer: fakeMeasurer,
  });
}

/** Геометрия жестов — таблицы строк полного плана (№28, вход ribbon-gestures). */
function geometryOf(plan: NotebookDrawPlan): RibbonGeometry {
  return { rowOffsetsPx: plan.rowOffsetsPx, rowLineIds: plan.rowLineIds };
}

/** Фиктивный карман: считает записи (эффект №26, контракт PocketWriter). */
function makePocket(): { writes: Notebook[]; writer: PocketWriter } {
  const writes: Notebook[] = [];
  return { writes, writer: { write: (nb) => writes.push(nb) } };
}

/** applyIntent + исполнение эффектов кармана — как это делает Entry (R3). */
function apply(
  state: EditorState,
  intent: EditorIntent,
  gen: ReturnType<typeof createIdGenerator>,
  pocket: { writer: PocketWriter },
): EditorState {
  const result = applyIntent(state, intent, gen);
  for (const effect of result.effects) {
    pocket.writer.write(effect.notebook);
  }
  return result.state;
}

/** Порядок строк ленты — массив id (сравнение до/после мутаций). */
function lineIds(nb: Notebook): string[] {
  return nb.lines.map((line) => line.id);
}

/** Таб-строка по id (сужение типа для колонок/черт). */
function tabLineOf(nb: Notebook, lineId: string): TabLine {
  const line = nb.lines.find((l) => l.id === lineId);
  if (line === undefined || line.kind !== 'tab') {
    throw new Error('ожидали живую таб-строку');
  }
  return line;
}

// ─── (а) Длинный документ: фикстура, детерминизм, лимит текстуры ────────────

describe('(а) длинный документ ниже лимита текстуры (приёмка КАРТЫ, №28)', () => {
  it('фикстура: 55 строк, чередование таб/текст, валидна по построению (№34)', () => {
    const { notebook } = buildDocument();
    expect(notebook.lines.length).toBe(LONG_DOCUMENT_ROW_COUNT);
    expect(LONG_DOCUMENT_ROW_COUNT).toBeGreaterThanOrEqual(50);
    expect(LONG_DOCUMENT_ROW_COUNT).toBeLessThanOrEqual(60);
    expect(LONG_DOCUMENT_TAB_ROW_COUNT).toBe(27);
    for (let i = 0; i < notebook.lines.length; i++) {
      expect(notebook.lines[i].kind).toBe(i % 2 === 0 ? 'text-band' : 'tab');
    }
    expect(validateNotebook(notebook).ok).toBe(true);
  });

  it('план строится и детерминирован на длинном документе (№14)', () => {
    const { notebook } = buildDocument();
    const first = buildPlan(notebook);
    const second = buildPlan(notebook);
    expect(JSON.stringify(second.primitives)).toBe(JSON.stringify(first.primitives));
    expect(first.primitives.length).toBeGreaterThan(0);
    expect(first.rowLineIds.length).toBe(LONG_DOCUMENT_ROW_COUNT);
    // Инвариант ручек (§5 ТЗ): зона на каждую систему таб-строки + одна на
    // текст-строку. Таб-строки фикстуры короткие — по одной системе, поэтому
    // счётчик совпадает с числом строк; пин — инвариант, не совпадение.
    const tabSystems = first.rowHandles.filter((handle) => handle.kind === 'tab').length;
    const textLines = LONG_DOCUMENT_ROW_COUNT - LONG_DOCUMENT_TAB_ROW_COUNT;
    expect(first.rowHandles.length).toBe(tabSystems + textLines);
  });

  it('(а) длинный документ: после доращивания зон (Т1 №2) высота × density 2.0 выше лимита — предупреждение выставлено, окно (№28) держит канву в лимите', () => {
    const { notebook } = buildDocument();
    const plan = buildPlan(notebook);
    // Документ вырос (межстрочные зоны доращены до 2·padPx + minGapPx,
    // ревизия Т1 №2) и на эталонной плотности 2.0 вышел за текстурный лимит.
    // Это документированное поведение: полный план не рисуют — канву держит
    // окно (№28), о выходе за лимит предупреждает canvasTextureHeightWarning.
    expect(plan.heightPx * DENSITY).toBeGreaterThanOrEqual(MAX_CANVAS_TEXTURE_HEIGHT_PX);
    expect(canvasTextureHeightWarning(plan.heightPx * DENSITY)).not.toBeNull();
    // Окно верхнего прокрута: срез непуст, видимая область эталонного
    // устройства (800 px × 2) — глубоко под лимитом: blank-out нет.
    const window = computeDrawWindow(plan.rowOffsetsPx, {
      scrollYPx: 0,
      viewportHeightPx: VIEWPORT_HEIGHT_PX,
      marginPx: VIEWPORT_HEIGHT_PX,
    });
    const sliced = applyDrawWindow(plan, window);
    expect(sliced.primitives.length).toBeGreaterThan(0);
    expect(VIEWPORT_HEIGHT_PX * DENSITY).toBeLessThan(MAX_CANVAS_TEXTURE_HEIGHT_PX);
  });
});

// ─── (б) Скролл-окно: срез сокращает примитивы — плавность (№28) ────────────

describe('(б) скролл-окно режет примитивы, документ цел (№28)', () => {
  it('окно середины документа: примитивы и ручки срезаны, высота и таблицы полные', () => {
    const { notebook } = buildDocument();
    const plan = buildPlan(notebook);
    const rowOffsets = plan.rowOffsetsPx;
    const scrollYPx = rowOffsets[25]; // середина документа
    const window = computeDrawWindow(rowOffsets, {
      scrollYPx,
      viewportHeightPx: VIEWPORT_HEIGHT_PX,
      marginPx: VIEWPORT_HEIGHT_PX, // резерв — высота вьюпорта на сторону
    });
    const sliced = applyDrawWindow(plan, window);

    // Срез реально уменьшает кадр: примитивов и ручек в окне меньше, чем в
    // полном плане (плавность скролла — стоимость кадра ограничена окном).
    expect(sliced.primitives.length).toBeLessThan(plan.primitives.length);
    expect(sliced.rowHandles.length).toBeLessThan(plan.rowHandles.length);
    // Срез ручек точен (§5 ТЗ): ровно все зоны строк окна — по одной на
    // систему каждой попавшей таб-строки и по одной на текст-строку.
    const visibleLineIds = new Set(sliced.rowLineIds.slice(window.firstRow, window.lastRow + 1));
    expect(sliced.rowHandles).toEqual(
      plan.rowHandles.filter((handle) => visibleLineIds.has(handle.lineId)),
    );
    // Канва и геометрия жестов остаются полными (decision 4 ADR-0005, №28).
    expect(sliced.heightPx).toBe(plan.heightPx);
    expect(sliced.rowOffsetsPx).toBe(plan.rowOffsetsPx);
    expect(sliced.rowLineIds).toBe(plan.rowLineIds);
    expect(sliced.rowLineIds.length).toBe(LONG_DOCUMENT_ROW_COUNT);
  });
});

// ─── (в) Drag строк обоих типов — ровно одна мутация (№36) ──────────────────

describe('(в) drag строк: одна мутация, undo возвращает (№36)', () => {
  it('таб-строка переносится вниз — один move-line, один undo, один карман', () => {
    const { gen, notebook } = buildDocument();
    const plan = buildPlan(notebook);
    const geometry = geometryOf(plan);
    const draggedId = notebook.lines[1].id; // первая таб-строка
    // Нижняя половина строки 4 — зазор после неё (пост-удалённая нумерация).
    const dropY = (plan.rowOffsetsPx[4] + plan.rowOffsetsPx[5]) / 2;
    const decision = resolveRibbonDrop(geometry, draggedId, dropY);
    if (decision === null || decision.isNoOp) {
      throw new Error('ожидали drop с мутацией');
    }

    const pocket = makePocket();
    let state = initialEditorState(notebook, 'edit');
    state = apply(
      state,
      { type: 'move-line', lineId: draggedId, toPosition: decision.toPosition },
      gen,
      pocket,
    );

    expect(lineIds(state.notebook)[decision.toPosition]).toBe(draggedId);
    expect(state.history.undo.length).toBe(1); // ровно один шаг истории (№25)
    expect(pocket.writes.length).toBe(1); // ровно одна запись кармана (№26)

    state = apply(state, { type: 'undo' }, gen, pocket);
    expect(lineIds(state.notebook)).toEqual(lineIds(notebook));
  });

  it('текст-строка переносится вверх — одна мутация, undo возвращает (№36)', () => {
    const { gen, notebook } = buildDocument();
    const plan = buildPlan(notebook);
    const geometry = geometryOf(plan);
    // Строка 4 — полоса из одной текст-строки (Т2а A1): план несёт id члена
    // полосы (адаптация чтения S4), модель адресует move-line по id полосы.
    const band = notebook.lines[4];
    if (band === undefined || band.kind !== 'text-band' || band.lines[0] === undefined) {
      throw new Error('фикстура сломана: строка 4 не полоса');
    }
    const draggedId = band.id; // текст-строка под первой таб-строкой
    // Драг адресует РЯД (Т2а: ряд полосы — одна ячейка, rowLineIds/ручки
    // несут id полосы); move-line понимает id полосы напрямую.
    const rowH = plan.rowOffsetsPx[2] - plan.rowOffsetsPx[1];
    const decision = resolveRibbonDrop(geometry, draggedId, plan.rowOffsetsPx[1] + rowH * 0.25);
    if (decision === null) {
      throw new Error('ожидали drop внутри ленты');
    }
    expect(decision.toPosition).toBe(1);

    const pocket = makePocket();
    let state = initialEditorState(notebook, 'edit');
    state = apply(
      state,
      { type: 'move-line', lineId: draggedId, toPosition: decision.toPosition },
      gen,
      pocket,
    );

    expect(lineIds(state.notebook)[1]).toBe(draggedId);
    expect(state.history.undo.length).toBe(1);
    state = apply(state, { type: 'undo' }, gen, pocket);
    expect(lineIds(state.notebook)).toEqual(lineIds(notebook));
  });

  it('drop в свою полосу — no-op, промах — null: мутаций нет (№36)', () => {
    const { notebook } = buildDocument();
    const plan = buildPlan(notebook);
    const geometry = geometryOf(plan);
    const draggedId = notebook.lines[1].id;
    const ownMidY = (plan.rowOffsetsPx[1] + plan.rowOffsetsPx[2]) / 2;
    expect(resolveRibbonDrop(geometry, draggedId, ownMidY)?.isNoOp).toBe(true);
    expect(resolveRibbonDrop(geometry, draggedId, plan.heightPx + 50)).toBeNull();
    expect(resolveRibbonDrop(geometry, draggedId, 5)).toBeNull();
  });
});

// ─── (г) Корзина: один delete-line, возврат только «Отменить» (№36, №25) ────

describe('(г) корзина: каскад delete-line, восстановление — «Отменить»', () => {
  const TRASH_RECT = { xPx: 0, yPx: 700, widthPx: WIDTH_PX, heightPx: 100 };

  it('зона корзины: попадание по вертикали внутри прямоугольника (№36)', () => {
    expect(isRibbonTrashHit(750, TRASH_RECT)).toBe(true);
    expect(isRibbonTrashHit(699, TRASH_RECT)).toBe(false);
    expect(isRibbonTrashHit(750, null)).toBe(false);
  });

  it('drop в корзину: строка ушла с каскадом, undo возвращает целиком (№19)', () => {
    const { gen, notebook } = buildDocument();
    const victimId = notebook.lines[3].id; // таб-строка с колонками и нотами
    const before = lineIds(notebook);
    const beforeLine = JSON.stringify(tabLineOf(notebook, victimId));

    const pocket = makePocket();
    let state = initialEditorState(notebook, 'edit');
    state = apply(state, { type: 'delete-line', lineId: victimId }, gen, pocket);

    expect(lineIds(state.notebook)).not.toContain(victimId);
    expect(state.notebook.lines.length).toBe(LONG_DOCUMENT_ROW_COUNT - 1);
    expect(state.history.undo.length).toBe(1);
    expect(pocket.writes.length).toBe(1);

    state = apply(state, { type: 'undo' }, gen, pocket);
    expect(lineIds(state.notebook)).toEqual(before);
    expect(JSON.stringify(tabLineOf(state.notebook, victimId))).toBe(beforeLine);
  });
});

// ─── (д) «Удалить выбранное» (№36, путь 2; каскад №19) ─────────────────────

describe('(д) «Удалить выбранное»: такт каскадом, вся строка — delete-line', () => {
  it('такт (колонки 1–3 между чертами) удаляется, соседи целы, один undo (№19)', () => {
    const { gen, notebook } = buildDocument();
    const line = tabLineOf(notebook, notebook.lines[1].id);
    // Черты в колонках 0 и 4 → такт = колонки 1..3.
    const measureIds = line.columns.slice(1, 4).map((c) => c.id);
    const untouchedIds = [line.columns[0].id, ...line.columns.slice(4).map((c) => c.id)];

    // Решение «такт vs строка» — тот же чистый резолвер, что вызывает экран
    // (2-й тур ревью этапа 6, находка 1а): сюита гоняет реальное решение,
    // а не рукописный интент.
    const selection: ColumnRangeSelection = {
      kind: 'column-range',
      lineId: line.id,
      columnIds: measureIds,
    };
    const intent = resolveDeletionIntent(selection, line);
    expect(intent).toEqual({
      type: 'delete-selected-columns',
      lineId: line.id,
      columnIds: measureIds,
    });

    const pocket = makePocket();
    let state = initialEditorState(notebook, 'edit');
    state = apply(state, intent, gen, pocket);

    const after = tabLineOf(state.notebook, line.id);
    expect(after.columns.map((c) => c.id)).toEqual(untouchedIds);
    expect(state.history.undo.length).toBe(1); // весь жест — один шаг истории
    expect(pocket.writes.length).toBe(1);

    state = apply(state, { type: 'undo' }, gen, pocket);
    expect(JSON.stringify(tabLineOf(state.notebook, line.id))).toBe(JSON.stringify(line));
  });

  it('выделение покрывает все колонки строки — решение шлёт delete-line (№36)', () => {
    const { gen, notebook } = buildDocument();
    const line = tabLineOf(notebook, notebook.lines[1].id);
    // Решение экрана — чистый резолвер (находка 1а): покрытие всех колонок —
    // строка целиком (deleteLine), а не колонки диапазона.
    const selection: ColumnRangeSelection = {
      kind: 'column-range',
      lineId: line.id,
      columnIds: line.columns.map((c) => c.id),
    };
    const intent = resolveDeletionIntent(selection, line);
    expect(intent).toEqual({ type: 'delete-line', lineId: line.id });

    const pocket = makePocket();
    let state = initialEditorState(notebook, 'edit');
    state = apply(state, intent, gen, pocket);

    expect(lineIds(state.notebook)).not.toContain(line.id);
    expect(state.history.undo.length).toBe(1);
    state = apply(state, { type: 'undo' }, gen, pocket);
    expect(lineIds(state.notebook)).toContain(line.id);
  });
});

// ─── (е) Позиционная вставка лонг-тапа (№36, решение 2) ────────────────────

describe('(е) лонг-тап пустого места: вставка в место нажатия (№36)', () => {
  it('верхняя половина строки 4 → позиция 4; строка встаёт между соседями', () => {
    const { gen, notebook } = buildDocument();
    const plan = buildPlan(notebook);
    const geometry = geometryOf(plan);
    // Верхняя половина строки 4: зазор над ней — позиция 4.
    const y = plan.rowOffsetsPx[4] + (plan.rowOffsetsPx[5] - plan.rowOffsetsPx[4]) * 0.25;
    expect(resolveRibbonInsertPosition(geometry, y)).toBe(4);

    const pocket = makePocket();
    let state = initialEditorState(notebook, 'edit');
    state = apply(state, { type: 'insert-text-line', position: 4, text: 'Вставка' }, gen, pocket);

    expect(lineIds(state.notebook).length).toBe(LONG_DOCUMENT_ROW_COUNT + 1);
    // Голая TextLine хранится полосой из одной строки (Т2а A1).
    expect(state.notebook.lines[4].kind).toBe('text-band');
    expect(lineIds(state.notebook)[3]).toBe(lineIds(notebook)[3]);
    expect(lineIds(state.notebook)[5]).toBe(lineIds(notebook)[4]);
    state = apply(state, { type: 'undo' }, gen, pocket);
    expect(lineIds(state.notebook)).toEqual(lineIds(notebook));
  });

  it('верхнее поле документа → 0, хвост бумаги → конец ленты (№36)', () => {
    const { notebook } = buildDocument();
    const plan = buildPlan(notebook);
    const geometry = geometryOf(plan);
    expect(resolveRibbonInsertPosition(geometry, 5)).toBe(0);
    expect(resolveRibbonInsertPosition(geometry, plan.heightPx + 10)).toBe(LONG_DOCUMENT_ROW_COUNT);
  });
});
