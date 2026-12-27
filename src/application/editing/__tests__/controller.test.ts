// Юнит-тесты контроллера редактора (этапы 5–6): конвейер «интент → мутация →
// push undo (№25) → сброс redo (№37) → эффект кармана (№26)», гейтинг
// режима чтения (№40), отказ без записи истории. Конвенции: ошибки —
// значения; история — снимки до мутации; jest-глобалы без импорта (R2).

import type { EditorClipboard, EditorIntent, EditorState, PocketWriter } from '../types';
import { applyIntent, initialEditorState } from '../controller';
import { canRedo, canUndo, MAX_HISTORY_DEPTH } from '../history';
import type { IdGenerator } from '../../../domain/tabulature/ids';
import { createIdGenerator } from '../../../domain/tabulature/ids';
import {
  addColumnText,
  createNotebook,
  createTabLine,
  createTextBand,
  createTextLine,
  insertLine,
  insertNote,
  setBarline,
  validateNotebook,
} from '../../../domain/tabulature/model';
import { layoutTabLine } from '../../../domain/layout-engine';
import type { ModelErrorCode, Notebook, TabLine, TextBand } from '../../../domain/tabulature/types';

// ─── Помощники ──────────────────────────────────────────────────────────────

/** Распаковка ok-результата доменной мутации (отказ = падение теста). */
function must<T>(result: { ok: boolean; value?: T; error?: unknown }): T {
  if (!result.ok) {
    throw new Error(`ожидали ok: ${JSON.stringify(result.error)}`);
  }
  return result.value as T;
}

/** Тетрадь с одной таб-строкой на 4 колонки, открытая в режиме правки. */
function baseState(): { state: EditorState; line: TabLine; notebook: Notebook } {
  const gen = createIdGenerator();
  let nb = createNotebook('Тестовая', gen);
  const line = createTabLine(4, gen);
  nb = must(insertLine(nb, line, 0, gen));
  return { state: initialEditorState(nb, 'edit'), line, notebook: nb };
}

/** Фикстура «таб / текст / таб» — три строки ленты в режиме правки.
 *  Текст-строка хранится полосой из одной строки (Т2а A1): в ленте
 *  только TabLine | TextBand, адресация — по id полосы. */
function threeLineState(): {
  state: EditorState;
  tabA: TabLine;
  text: TextBand;
  tabB: TabLine;
} {
  const gen = createIdGenerator();
  let nb = createNotebook('Тестовая', gen);
  const tabA = createTabLine(4, gen);
  const text = createTextBand([createTextLine('Припев', gen)], gen);
  const tabB = createTabLine(2, gen);
  nb = must(insertLine(nb, tabA, 0, gen));
  nb = must(insertLine(nb, text, 1, gen));
  nb = must(insertLine(nb, tabB, 2, gen));
  return { state: initialEditorState(nb, 'edit'), tabA, text, tabB };
}

/** Фиктивный карман: считает записи и копит тетради (эффект №26). */
function makePocket(): { writes: Notebook[]; writer: PocketWriter } {
  const writes: Notebook[] = [];
  return { writes, writer: { write: (nb) => writes.push(nb) } };
}

/** Применяет интент, исполняет эффекты кармана и возвращает состояние. */
function apply(
  state: EditorState,
  intent: EditorIntent,
  pocket: { writer: PocketWriter } | null,
): EditorState {
  const result = applyIntent(state, intent, createIdGenerator());
  if (pocket !== null) {
    // R2-шов (5е ревью ST-5): записи идут строго через PocketWriter — тот
    // же контракт, что исполняет Entry-уровень, а не прямой push в массив.
    for (const effect of result.effects) {
      pocket.writer.write(effect.notebook);
    }
  }
  return result.state;
}

// ─── Базовый конвейер: мутация + push undo + эффект кармана (№25, №26) ──────

describe('конвейер мутации (№25, №26, №37)', () => {
  it('успешная мутация меняет тетрадь, толкает снимок и пишет карман', () => {
    const { state, line } = baseState();
    const pocket = makePocket();

    const next = apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 7,
      },
      pocket,
    );

    const col = (next.notebook.lines[0] as TabLine).columns[0];
    expect(col.notes).toHaveLength(1);
    expect(col.notes[0].fret).toBe(7);
    expect(canUndo(next.history)).toBe(true);
    expect(canRedo(next.history)).toBe(false);
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(next.notebook);
  });

  it('предупреждение от прежнего отказа снимается успешной мутацией', () => {
    const { state, line } = baseState();
    // Черта в пустую колонку, затем повторная черта в неё же = отказ.
    const barred = apply(
      state,
      { type: 'set-barline', lineId: line.id, columnId: line.columns[1].id },
      null,
    );
    const refused = apply(
      barred,
      { type: 'set-barline', lineId: line.id, columnId: line.columns[1].id },
      null,
    );
    expect(refused.warning).not.toBeNull();

    const recovered = apply(
      refused,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 5,
      },
      null,
    );
    expect(recovered.warning).toBeNull();
  });
});

// ─── Мутации нот и колонок: конвейер для каждого интента (№21, №35) ─────────

describe('мутации нот и колонок через конвейер (№21, №35)', () => {
  /** Тетрадь baseState с нотой (лад 7) в ячейке «струна 0 × колонка 1». */
  function stateWithNote(): { state: EditorState; line: TabLine } {
    const { state, line } = baseState();
    const withNote = must(
      insertNote(
        state.notebook,
        { lineId: line.id, columnId: line.columns[1].id, stringIndex: 0 },
        7,
        createIdGenerator(),
      ),
    );
    return { state: { ...state, notebook: withNote }, line };
  }

  /** stateWithNote плюс текст «сустейн» на той же колонке (setup через домен). */
  function stateWithNoteAndText(): { state: EditorState; line: TabLine } {
    const { state, line } = stateWithNote();
    const withText = must(
      addColumnText(state.notebook, line.id, line.columns[1].id, 'сустейн', createIdGenerator()),
    );
    return { state: { ...state, notebook: withText }, line };
  }

  it('edit-note меняет лад, id ноты сохраняется; push undo и карман как у любой мутации', () => {
    const { state, line } = stateWithNote();
    const noteId = (state.notebook.lines[0] as TabLine).columns[1].notes[0].id;
    const pocket = makePocket();

    const next = apply(
      state,
      {
        type: 'edit-note',
        lineId: line.id,
        columnId: line.columns[1].id,
        stringIndex: 0,
        fret: 9,
      },
      pocket,
    );

    const note = (next.notebook.lines[0] as TabLine).columns[1].notes[0];
    expect(note.fret).toBe(9);
    expect(note.id).toBe(noteId);
    expect(canUndo(next.history)).toBe(true);
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(next.notebook);
  });

  it('delete-note очищает ячейку, колонка остаётся; push undo и карман', () => {
    const { state, line } = stateWithNote();
    const pocket = makePocket();

    const next = apply(
      state,
      {
        type: 'delete-note',
        lineId: line.id,
        columnId: line.columns[1].id,
        stringIndex: 0,
      },
      pocket,
    );

    const lineAfter = next.notebook.lines[0] as TabLine;
    expect(lineAfter.columns[1].notes).toHaveLength(0);
    expect(lineAfter.columns).toHaveLength(4);
    expect(canUndo(next.history)).toBe(true);
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(next.notebook);
  });

  it('insert-column слева вставляет пустую колонку между соседями; push undo и карман', () => {
    const { state, line } = baseState();
    const pocket = makePocket();

    const next = apply(
      state,
      {
        type: 'insert-column',
        lineId: line.id,
        columnId: line.columns[1].id,
        side: 'left',
      },
      pocket,
    );

    const columns = (next.notebook.lines[0] as TabLine).columns;
    expect(columns).toHaveLength(5);
    expect(columns[1].notes).toHaveLength(0);
    expect(columns[2].id).toBe(line.columns[1].id);
    expect(canUndo(next.history)).toBe(true);
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(next.notebook);
  });

  it('clear-column снимает ноты и тексты, колонка остаётся; push undo и карман', () => {
    const { state, line } = stateWithNoteAndText();
    const pocket = makePocket();

    const next = apply(
      state,
      {
        type: 'clear-column',
        lineId: line.id,
        columnId: line.columns[1].id,
      },
      pocket,
    );

    const lineAfter = next.notebook.lines[0] as TabLine;
    expect(lineAfter.columns[1].notes).toHaveLength(0);
    expect(lineAfter.texts.filter((text) => text.columnId === line.columns[1].id)).toHaveLength(0);
    expect(lineAfter.columns).toHaveLength(4);
    expect(lineAfter.columns[1].id).toBe(line.columns[1].id);
    expect(canUndo(next.history)).toBe(true);
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(next.notebook);
  });

  it('delete-column удаляет колонку с нотами и текстами, соседние целы; push undo и карман', () => {
    const { state, line } = stateWithNoteAndText();
    const pocket = makePocket();

    const next = apply(
      state,
      {
        type: 'delete-column',
        lineId: line.id,
        columnId: line.columns[1].id,
      },
      pocket,
    );

    const lineAfter = next.notebook.lines[0] as TabLine;
    expect(lineAfter.columns).toHaveLength(3);
    expect(lineAfter.columns[1].id).toBe(line.columns[2].id);
    expect(lineAfter.texts.some((text) => text.columnId === line.columns[1].id)).toBe(false);
    expect(canUndo(next.history)).toBe(true);
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(next.notebook);
  });
});

// ─── Глубина 3 и вытеснение старейшего (№25) ────────────────────────────────

describe('глубина истории ≤ 3 (№25)', () => {
  it('три мутации дают ровно три undo (undo доступен ровно 3 раза)', () => {
    const { state, line } = baseState();
    const pocket = makePocket();

    let s = state;
    s = apply(
      s,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 1,
      },
      pocket,
    );
    s = apply(
      s,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[1].id,
        stringIndex: 1,
        fret: 2,
      },
      pocket,
    );
    s = apply(
      s,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[2].id,
        stringIndex: 2,
        fret: 3,
      },
      pocket,
    );
    expect(s.history.undo).toHaveLength(3);

    s = apply(s, { type: 'undo' }, pocket);
    expect(canUndo(s.history)).toBe(true);
    s = apply(s, { type: 'undo' }, pocket);
    expect(canUndo(s.history)).toBe(true);
    s = apply(s, { type: 'undo' }, pocket);
    expect(s.notebook).toBe(state.notebook); // вернулись к исходной тетради
    expect(canUndo(s.history)).toBe(false); // четвёртого undo нет
    expect(canRedo(s.history)).toBe(true);
    // Карман: 3 мутации + 3 отката — карман равен видимому черновику (№26),
    // последняя запись — исходная тетрадь (отменённое не воскреснет).
    expect(pocket.writes).toHaveLength(6);
    expect(pocket.writes[5]).toBe(state.notebook);
  });

  it('четвёртая мутация вытесняет старейший снимок — восстановится второй', () => {
    const { state, line } = baseState();
    let s = state;
    s = apply(
      s,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 1,
      },
      null,
    );
    s = apply(
      s,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[1].id,
        stringIndex: 1,
        fret: 2,
      },
      null,
    );
    s = apply(
      s,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[2].id,
        stringIndex: 2,
        fret: 3,
      },
      null,
    );
    s = apply(
      s,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[3].id,
        stringIndex: 3,
        fret: 4,
      },
      null,
    );

    expect(s.history.undo).toHaveLength(MAX_HISTORY_DEPTH);
    // Снимок исходной тетради вытеснен: три undo приводят к состоянию
    // после ПЕРВОЙ мутации — нота fret=1 в колонке 0, остальные пусты.
    s = apply(s, { type: 'undo' }, null);
    s = apply(s, { type: 'undo' }, null);
    s = apply(s, { type: 'undo' }, null);
    expect(canUndo(s.history)).toBe(false);
    expect(canRedo(s.history)).toBe(true);

    const columns = (s.notebook.lines[0] as TabLine).columns;
    expect(columns[0].notes).toHaveLength(1);
    expect(columns[0].notes[0].fret).toBe(1);
    expect(columns[1].notes).toHaveLength(0);
    expect(columns[2].notes).toHaveLength(0);
    expect(columns[3].notes).toHaveLength(0);
  });

  it('интерливинг (5г): undo → три мутации — redo оборван, лимит 3 и вытеснение держатся', () => {
    const { state, line } = baseState();
    let s = state;
    // M1–M3: три вставки колонок.
    for (let i = 0; i < 3; i++) {
      s = apply(
        s,
        { type: 'insert-column', lineId: line.id, columnId: line.columns[0].id, side: 'right' },
        null,
      );
    }
    s = apply(s, { type: 'undo' }, null);
    s = apply(s, { type: 'undo' }, null);
    const afterFirstMutation = s.notebook; // после M1: последний отнятый снимок
    expect(canRedo(s.history)).toBe(true);

    // M4–M6: три новые мутации — обрывают redo-ветку и вытесняют снимок
    // исходной тетради (старейший в стеке).
    for (let i = 0; i < 3; i++) {
      s = apply(
        s,
        { type: 'insert-column', lineId: line.id, columnId: line.columns[0].id, side: 'right' },
        null,
      );
    }
    expect(s.history.undo).toHaveLength(MAX_HISTORY_DEPTH);
    expect(canRedo(s.history)).toBe(false);

    // Ровно три undo: вернулись к состоянию после M1 — исходный снимок
    // вытеснен, но лимит глубины не сломан интерливингом.
    s = apply(s, { type: 'undo' }, null);
    s = apply(s, { type: 'undo' }, null);
    s = apply(s, { type: 'undo' }, null);
    expect(canUndo(s.history)).toBe(false);
    expect(canRedo(s.history)).toBe(true);
    expect(s.notebook).toBe(afterFirstMutation);
    expect(s.notebook).not.toBe(state.notebook); // снимок исходной тетради вытеснен
  });
});

// ─── Redo-ветка (№37) ───────────────────────────────────────────────────────

describe('redo-ветка (№37)', () => {
  it('undo → redo восстанавливает состояние', () => {
    const { state, line } = baseState();
    let s = apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 9,
      },
      null,
    );
    const mutated = s.notebook;

    s = apply(s, { type: 'undo' }, null);
    expect(s.notebook).toBe(state.notebook);
    expect(canRedo(s.history)).toBe(true);

    s = apply(s, { type: 'redo' }, null);
    expect(s.notebook).toBe(mutated); // самый свежий отменённый снимок
    expect(canRedo(s.history)).toBe(false);
    expect(canUndo(s.history)).toBe(true);
  });

  it('новая мутация после undo очищает redo-ветку (Redo становится недоступен)', () => {
    const { state, line } = baseState();
    let s = apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 9,
      },
      null,
    );
    s = apply(s, { type: 'undo' }, null);
    expect(canRedo(s.history)).toBe(true);

    s = apply(
      s,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[1].id,
        stringIndex: 1,
        fret: 8,
      },
      null,
    );
    expect(canRedo(s.history)).toBe(false);
    expect(canUndo(s.history)).toBe(true); // отмена новой мутации доступна
  });

  it('redo при пустой ветке ничего не меняет', () => {
    const { state } = baseState();
    const s = apply(state, { type: 'redo' }, null);
    expect(s).toBe(state);
  });

  it('undo при пустой истории ничего не меняет', () => {
    const { state } = baseState();
    const s = apply(state, { type: 'undo' }, null);
    expect(s).toBe(state);
  });

  it('несколько undo/redo подряд идут по стеку в правильном порядке', () => {
    const { state, line } = baseState();
    let s = apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 1,
      },
      null,
    );
    const m1 = s.notebook;
    s = apply(
      s,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[1].id,
        stringIndex: 1,
        fret: 2,
      },
      null,
    );
    const m2 = s.notebook;

    s = apply(s, { type: 'undo' }, null);
    expect(s.notebook).toBe(m1);
    s = apply(s, { type: 'undo' }, null);
    expect(s.notebook).toBe(state.notebook);
    s = apply(s, { type: 'redo' }, null);
    expect(s.notebook).toBe(m1);
    s = apply(s, { type: 'redo' }, null);
    expect(s.notebook).toBe(m2);
  });
});

// ─── Отказ мутации: без истории, без кармана, с предупреждением ─────────────

// ─── Карман следует за тетрадью на undo/redo (№26, №37) ─────────────────────

describe('undo/redo пишут карман (№26): карман равен видимому черновику', () => {
  /** Черта-7 в первой ячейке — общая setup-мутация для тестов отката. */
  function mutate(
    state: EditorState,
    line: TabLine,
    pocket: { writer: PocketWriter },
  ): EditorState {
    return apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 7,
      },
      pocket,
    );
  }

  it('undo после мутации пишет карман с восстановленной тетрадью', () => {
    const { state, line } = baseState();
    const pocket = makePocket();

    const mutated = mutate(state, line, pocket);
    const undone = apply(mutated, { type: 'undo' }, pocket);

    expect(canUndo(undone.history)).toBe(false);
    expect(canRedo(undone.history)).toBe(true);
    expect(pocket.writes).toHaveLength(2);
    expect(pocket.writes[0]).toBe(mutated.notebook);
    expect(pocket.writes[1]).toBe(undone.notebook);
    expect(undone.notebook).toBe(state.notebook);
  });

  it('redo пишет карман с восстановленным снимком', () => {
    const { state, line } = baseState();
    const pocket = makePocket();

    const mutated = mutate(state, line, pocket);
    const undone = apply(mutated, { type: 'undo' }, pocket);
    const redone = apply(undone, { type: 'redo' }, pocket);

    expect(pocket.writes).toHaveLength(3);
    expect(pocket.writes[2]).toBe(redone.notebook);
  });

  it('undo в режиме чтения тоже пишет карман (исключение «чтение не трогает карман»)', () => {
    const { state, line } = baseState();
    const pocket = makePocket();

    const mutated = mutate(state, line, pocket);
    const readMode: EditorState = { ...mutated, mode: 'read' };
    const undone = apply(readMode, { type: 'undo' }, pocket);

    expect(pocket.writes).toHaveLength(2);
    expect(pocket.writes[1]).toBe(undone.notebook);
  });

  it('redo в режиме чтения тоже пишет карман (симметрия с undo, 5в)', () => {
    const { state, line } = baseState();
    const pocket = makePocket();

    const mutated = mutate(state, line, pocket);
    const readMode: EditorState = { ...mutated, mode: 'read' };
    const undone = apply(readMode, { type: 'undo' }, pocket);
    const redone = apply(undone, { type: 'redo' }, pocket);

    expect(pocket.writes).toHaveLength(3);
    expect(pocket.writes[2]).toBe(redone.notebook);
    expect(redone.notebook).toBe(mutated.notebook);
  });

  it('undo при пустой истории карман не пишет (состояние не тронуто)', () => {
    const { state } = baseState();
    const pocket = makePocket();

    const untouched = apply(state, { type: 'undo' }, pocket);

    expect(pocket.writes).toHaveLength(0);
    expect(untouched).toBe(state);
  });
});

describe('отказ мутации (ModelResult err)', () => {
  it('черта в колонку с нотами: тетрадь/история не тронуты, предупреждение, карман чист', () => {
    const { state, line } = baseState();
    const pocket = makePocket();

    // Нота в колонку 0, затем черта в ту же колонку → отказ (№18).
    const withNote = apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 3,
      },
      pocket,
    );
    expect(withNote.history.undo).toHaveLength(1);
    expect(pocket.writes).toHaveLength(1);

    const refused = apply(
      withNote,
      { type: 'set-barline', lineId: line.id, columnId: line.columns[0].id },
      pocket,
    );

    expect(refused.notebook).toBe(withNote.notebook); // тетрадь не изменилась
    expect(refused.history).toBe(withNote.history); // история не изменилась
    expect(refused.warning?.code).toBe('barline-column-not-empty');
    expect(pocket.writes).toHaveLength(1); // карман не записан
    expect(canRedo(refused.history)).toBe(false);
  });

  it('отказ не чистит redo-ветку — её обрывает только новая мутация', () => {
    const { state, line } = baseState();
    // Ноты в колонки 0 и 1; undo снимает только последнюю (нота колонки 1),
    // в колонке 0 нота остаётся — на ней и отказываемся.
    let s = apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 1,
      },
      null,
    );
    s = apply(
      s,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[1].id,
        stringIndex: 1,
        fret: 2,
      },
      null,
    );
    s = apply(s, { type: 'undo' }, null);
    expect(canRedo(s.history)).toBe(true);

    const refused = apply(
      s,
      { type: 'set-barline', lineId: line.id, columnId: line.columns[0].id },
      null,
    );
    expect(refused.warning?.code).toBe('barline-column-not-empty');
    expect(refused.history).toBe(s.history); // отказ историю не трогает
    expect(canRedo(refused.history)).toBe(true); // redo уцелел
  });

  it('undo снимает прежнее предупреждение (снятие — не только у успешной мутации)', () => {
    const { state, line } = baseState();
    let s = apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 3,
      },
      null,
    );
    // Черта в колонку с нотой — отказ, предупреждение в состоянии (5а).
    s = apply(s, { type: 'set-barline', lineId: line.id, columnId: line.columns[0].id }, null);
    expect(s.warning).not.toBeNull();

    s = apply(s, { type: 'undo' }, null);
    expect(s.warning).toBeNull();
    expect(s.notebook).toBe(state.notebook); // откат сработал
  });

  it('redo снимает прежнее предупреждение (симметрично undo, 5а)', () => {
    const { state, line } = baseState();
    let s = apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 3,
      },
      null,
    );
    s = apply(
      s,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[1].id,
        stringIndex: 1,
        fret: 4,
      },
      null,
    );
    s = apply(s, { type: 'set-barline', lineId: line.id, columnId: line.columns[0].id }, null);
    expect(s.warning).not.toBeNull();
    s = apply(s, { type: 'undo' }, null);
    expect(s.warning).toBeNull();

    // Отказ после undo снова кладёт предупреждение; redo его снимает.
    s = apply(s, { type: 'set-barline', lineId: line.id, columnId: line.columns[0].id }, null);
    expect(s.warning).not.toBeNull();
    s = apply(s, { type: 'redo' }, null);
    expect(s.warning).toBeNull();
    expect((s.notebook.lines[0] as TabLine).columns[0].notes).toHaveLength(1); // redo вернул ноту
    expect((s.notebook.lines[0] as TabLine).columns[1].notes).toHaveLength(1); // и вторую тоже
  });

  it('отказ мутации сохраняет валидное выделение (5б: отказ трогает только warning)', () => {
    const { state, line } = baseState();
    const withNote = apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 3,
      },
      null,
    );
    const selected: EditorState = {
      ...withNote,
      selection: { kind: 'cell', lineId: line.id, columnId: line.columns[1].id, stringIndex: 2 },
    };
    const refused = apply(
      selected,
      { type: 'set-barline', lineId: line.id, columnId: line.columns[0].id },
      null,
    );
    expect(refused.warning?.code).toBe('barline-column-not-empty');
    // Выделение живой цели пережило отказ — панель не мигнула.
    expect(refused.selection).toEqual(selected.selection);
  });
});

// ─── Гейтинг режима чтения (№40) ───────────────────────────────────────────

describe('гейтинг режима чтения (№40)', () => {
  it('в режиме чтения интенты ввода игнорируются без ошибок и без кармана', () => {
    const { state, line } = baseState();
    const readState: EditorState = { ...state, mode: 'read' };
    const pocket = makePocket();

    const s = apply(
      readState,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 5,
      },
      pocket,
    );

    expect(s).toBe(readState); // состояние не менялось вовсе
    expect((s.notebook.lines[0] as TabLine).columns[0].notes).toHaveLength(0);
    expect(s.history.undo).toHaveLength(0);
    expect(pocket.writes).toHaveLength(0);
  });

  it('в режиме чтения undo/redo разрешены (тулбар №37 доступен в обоих режимах)', () => {
    const { state, line } = baseState();
    let s = apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 6,
      },
      null,
    );
    s = { ...s, mode: 'read' };

    s = apply(s, { type: 'undo' }, null);
    expect(s.notebook).toBe(state.notebook); // отмена сработала в чтении

    s = apply(s, { type: 'redo' }, null);
    expect((s.notebook.lines[0] as TabLine).columns[0].notes).toHaveLength(1); // возврат тоже
  });
});

// ─── Строки ленты и тексты колонок через конвейер ───────────────────────────

describe('операции строк и текстов (№36, №35)', () => {
  it('insert-tab-line вставляет строку с колонками и пишет карман', () => {
    const { state } = baseState();
    const pocket = makePocket();
    const s = apply(state, { type: 'insert-tab-line', position: 1, columnCount: 2 }, pocket);
    expect(s.notebook.lines).toHaveLength(2);
    const inserted = s.notebook.lines[1] as TabLine;
    expect(inserted.kind).toBe('tab');
    expect(inserted.columns).toHaveLength(2);
    expect(pocket.writes).toHaveLength(1);
    expect(canUndo(s.history)).toBe(true);
  });

  it('insert-text-line вставляет текст-строку с заданным текстом', () => {
    const { state } = baseState();
    const s = apply(state, { type: 'insert-text-line', position: 0, text: 'Припев' }, null);
    // Голая TextLine нормализуется в полосу из одной строки (Т2а A1):
    // id полосы свежий (tb-), id самой текст-строки сохранён.
    expect(s.notebook.lines[0]).toMatchObject({
      kind: 'text-band',
      lines: [{ kind: 'text', text: 'Припев' }],
    });
  });

  it('insertLine с недопустимой позицией даёт предупреждение без мутации', () => {
    const { state } = baseState();
    const s = apply(state, { type: 'insert-tab-line', position: 99, columnCount: 2 }, null);
    expect(s.warning?.code).toBe('position-out-of-range');
    expect(s.notebook).toBe(state.notebook);
  });

  it('columnCount нецелый/отрицательный — отказ invalid-notebook до мутации (тур-2 находка 5)', () => {
    const { state } = baseState();
    for (const columnCount of [2.5, -1, Number.NaN]) {
      const refused = apply(state, { type: 'insert-tab-line', position: 1, columnCount }, null);
      expect(refused.warning?.code).toBe('invalid-notebook');
      expect(refused.notebook).toBe(state.notebook); // тетрадь не тронута
      expect(refused.history).toBe(state.history); // «успешной» пустой строки нет
    }
  });

  it('add-column-text добавляет текст; четвёртый текст — отказ column-text-limit', () => {
    const { state, line } = baseState();
    let s = state;
    for (let i = 0; i < 3; i++) {
      s = apply(
        s,
        {
          type: 'add-column-text',
          lineId: line.id,
          columnId: line.columns[0].id,
          text: `т${String(i)}`,
        },
        null,
      );
    }
    expect(s.warning).toBeNull();
    const fourth = apply(
      s,
      { type: 'add-column-text', lineId: line.id, columnId: line.columns[0].id, text: 'лишний' },
      null,
    );
    expect(fourth.warning?.code).toBe('column-text-limit');
    expect(fourth.notebook).toBe(s.notebook);
  });

  it('add-column-text длиннее порога — отказ column-text-too-long (№24)', () => {
    const { state, line } = baseState();
    const refused = apply(
      state,
      {
        type: 'add-column-text',
        lineId: line.id,
        columnId: line.columns[0].id,
        text: '1234567890123',
      },
      null,
    );
    expect(refused.warning?.code).toBe('column-text-too-long');
    expect(refused.notebook).toBe(state.notebook); // тетрадь не тронута
    expect(refused.history).toBe(state.history); // отказ историю не пишет (№25)
  });
});

// ─── Строки ленты этапа 6: перенос и удаление (№36) ─────────────────────────

/** Интенты новых операций этапа 6 против фикстуры «таб / текст / таб». */
function stage6Intents(f: ReturnType<typeof threeLineState>): EditorIntent[] {
  return [
    { type: 'move-line', lineId: f.tabB.id, toPosition: 0 },
    { type: 'delete-line', lineId: f.text.id },
    {
      type: 'delete-selected-columns',
      lineId: f.tabB.id,
      columnIds: [f.tabB.columns[0].id, f.tabB.columns[1].id],
    },
  ];
}

describe('перенос и удаление строк (№36)', () => {
  it('move-line переносит строку: ровно один undo-шаг и один карман', () => {
    const { state, tabA, text, tabB } = threeLineState();
    const pocket = makePocket();

    const moved = apply(state, { type: 'move-line', lineId: tabB.id, toPosition: 0 }, pocket);

    // Порядок ленты: табB / табA / текст — одна перестановка, ссылки живы.
    expect(moved.notebook.lines.map((l) => l.id)).toEqual([tabB.id, tabA.id, text.id]);
    expect(moved.notebook.lines[0]).toBe(tabB);
    expect(moved.warning).toBeNull();
    expect(moved.history.undo).toHaveLength(1); // ровно один undo-шаг (№25)
    expect(moved.history.undo[0]).toBe(state.notebook);
    expect(moved.history.redo).toEqual([]); // redo-ветка чиста (№37)
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(moved.notebook);
  });

  it('move-line на текущую позицию — no-op: конвейер не пишет ни шага, ни кармана', () => {
    const { state, text } = threeLineState();
    const pocket = makePocket();

    const moved = apply(state, { type: 'move-line', lineId: text.id, toPosition: 1 }, pocket);

    // Модель вернула ту же ссылку — «мутации нет» сквозь весь конвейер
    // (ADR-0007, решение 3; ревью этапа 6, находка 3а): ни undo-шага
    // (фантомный шаг занял бы слот окна ≤ 3 и оборвал redo), ни кармана;
    // состояние возвращается той же ссылкой, предупреждение не тронуто.
    expect(moved.notebook).toBe(state.notebook);
    expect(moved).toBe(state);
    expect(moved.history).toBe(state.history);
    expect(pocket.writes).toHaveLength(0);
  });

  it('move-line с недопустимой позицией — предупреждение position-out-of-range', () => {
    const { state, tabA } = threeLineState();
    // 3 строки: после удаления валидны позиции 0..1 — остальное вне диапазона.
    for (const toPosition of [-1, 3, 2.5, Number.NaN]) {
      const refused = apply(state, { type: 'move-line', lineId: tabA.id, toPosition }, null);
      expect(refused.warning?.code).toBe('position-out-of-range');
      expect(refused.notebook).toBe(state.notebook);
      expect(refused.history).toBe(state.history);
    }
  });

  it('delete-line уносит таб-строку каскадом (№19); ровно один undo возвращает ленту', () => {
    const { state, tabA, text, tabB } = threeLineState();
    const pocket = makePocket();
    // Нота в удаляемой строке — каскад уносит её вместе с колонкой (№19).
    const withNote = apply(
      state,
      {
        type: 'insert-note',
        lineId: tabB.id,
        columnId: tabB.columns[0].id,
        stringIndex: 0,
        fret: 9,
      },
      pocket,
    );

    const deleted = apply(withNote, { type: 'delete-line', lineId: tabB.id }, pocket);

    expect(deleted.notebook.lines.map((l) => l.id)).toEqual([tabA.id, text.id]);
    expect(JSON.stringify(deleted.notebook)).not.toContain(tabB.columns[0].id); // каскад
    expect(deleted.history.undo).toHaveLength(2); // нота + удаление одним шагом
    expect(deleted.history.undo[1]).toBe(withNote.notebook);
    expect(pocket.writes).toHaveLength(2);

    const restored = apply(deleted, { type: 'undo' }, null);
    expect(restored.notebook).toBe(withNote.notebook); // вся лента одним шагом (№25)
  });

  it('delete-line последней строки даёт валидную пустую ленту (№6)', () => {
    const { state, line } = baseState();
    const s = apply(state, { type: 'delete-line', lineId: line.id }, null);
    expect(s.notebook.lines).toHaveLength(0);
    expect(s.history.undo).toHaveLength(1);
    expect(canUndo(s.history)).toBe(true);
  });

  it('delete-line неизвестной строки — предупреждение line-not-found без мутации', () => {
    const { state } = threeLineState();
    const pocket = makePocket();
    const refused = apply(state, { type: 'delete-line', lineId: 'no-such-line' }, pocket);
    expect(refused.warning?.code).toBe('line-not-found');
    expect(refused.notebook).toBe(state.notebook);
    expect(refused.history).toBe(state.history);
    expect(pocket.writes).toHaveLength(0);
  });

  it('delete-selected-columns удаляет такт: две колонки — один undo-шаг и один карман', () => {
    const { state, line } = baseState();
    const pocket = makePocket();
    // Текст колонке 0 — каскад удаления уносит и его (№19).
    const withText = apply(
      state,
      { type: 'add-column-text', lineId: line.id, columnId: line.columns[0].id, text: 'медленно' },
      pocket,
    );

    const deleted = apply(
      withText,
      {
        type: 'delete-selected-columns',
        lineId: line.id,
        columnIds: [line.columns[0].id, line.columns[1].id],
      },
      pocket,
    );

    const cols = (deleted.notebook.lines[0] as TabLine).columns;
    expect(cols.map((c) => c.id)).toEqual([line.columns[2].id, line.columns[3].id]);
    expect(deleted.history.undo).toHaveLength(2); // текст + такт одним шагом (№25)
    expect(deleted.history.undo[1]).toBe(withText.notebook);
    expect(pocket.writes).toHaveLength(2); // один эффект кармана на интент (№26)

    // Один undo возвращает обе колонки с текстом; redo снова их снимает.
    const restored = apply(deleted, { type: 'undo' }, null);
    expect(restored.notebook).toBe(withText.notebook);
    const back = apply(restored, { type: 'redo' }, null);
    expect(back.notebook).toBe(deleted.notebook);
  });

  it('такт между чертами удаляется перечислением его колонок (№36, №18)', () => {
    const { state, line } = baseState();
    // Черта в колонке 1: такт «до черты» — колонка 0.
    const barred = apply(
      state,
      { type: 'set-barline', lineId: line.id, columnId: line.columns[1].id },
      null,
    );
    const s = apply(
      barred,
      {
        type: 'delete-selected-columns',
        lineId: line.id,
        columnIds: [line.columns[0].id],
      },
      null,
    );
    const cols = (s.notebook.lines[0] as TabLine).columns;
    expect(cols.map((c) => c.id)).toEqual([
      line.columns[1].id,
      line.columns[2].id,
      line.columns[3].id,
    ]);
    expect(cols[0].kind).toBe('barline'); // черта цела
    expect(s.history.undo).toHaveLength(2); // черта + такт одним шагом
  });

  it('delete-selected-columns с отказом в середине — всё отменяется (all-or-nothing)', () => {
    const { state, line } = baseState();
    const pocket = makePocket();
    const refused = apply(
      state,
      {
        type: 'delete-selected-columns',
        lineId: line.id,
        columnIds: [line.columns[0].id, 'no-such-column'],
      },
      pocket,
    );
    expect(refused.warning?.code).toBe('column-not-found');
    expect(refused.notebook).toBe(state.notebook); // первое удаление отброшено
    expect(refused.history).toBe(state.history); // история не пишется
    expect(pocket.writes).toHaveLength(0);
  });

  it('пустой список колонок — отказ invalid-notebook до мутаций', () => {
    const { state, line } = baseState();
    const refused = apply(
      state,
      { type: 'delete-selected-columns', lineId: line.id, columnIds: [] },
      null,
    );
    expect(refused.warning?.code).toBe('invalid-notebook');
    expect(refused.notebook).toBe(state.notebook);
    expect(refused.history).toBe(state.history);
  });
});

// ─── Удаление набором строк (Т2а S3): один интент = один шаг истории (№26) ──

/** Фикстура «полоса(верх,низ) / таб / полоса(одиночка)» в режиме правки (Т2а S3). */
function bandedState(): { state: EditorState; bandX: TextBand; tab: TabLine; bandY: TextBand } {
  const gen = createIdGenerator();
  let nb = createNotebook('Набор', gen);
  const bandX = createTextBand([createTextLine('верх', gen), createTextLine('низ', gen)], gen);
  nb = must(insertLine(nb, bandX, 0, gen));
  nb = must(insertLine(nb, createTabLine(4, gen), 1, gen));
  nb = must(insertLine(nb, createTextLine('одиночка', gen), 2, gen));
  return {
    state: initialEditorState(nb, 'edit'),
    bandX,
    tab: nb.lines[1] as TabLine,
    bandY: nb.lines[2] as TextBand,
  };
}

describe('delete-lines: удаление набором строк (Т2а S3)', () => {
  it('удаляет член пары: сосед выживает; ровно один undo-шаг, undo/redo симметричны', () => {
    const f = bandedState();
    const top = f.bandX.lines[0];
    if (top === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const pocket = makePocket();

    const deleted = apply(f.state, { type: 'delete-lines', lineIds: [top.id] }, pocket);

    // Полоса X жива с тем же id, выжил нижний член; соседние строки целы.
    const band = deleted.notebook.lines[0];
    if (band === undefined || band.kind !== 'text-band') {
      throw new Error('тест сломан: ожидали полосу на месте пары');
    }
    expect(band.id).toBe(f.bandX.id);
    expect(band.lines.map((m) => m.id)).toEqual([f.bandX.lines[1]?.id]);
    expect(deleted.notebook.lines.map((l) => l.id)).toEqual([f.bandX.id, f.tab.id, f.bandY.id]);
    // Один интент = один шаг истории и один эффект кармана (№26).
    expect(deleted.history.undo).toHaveLength(1);
    expect(deleted.history.undo[0]).toBe(f.state.notebook);
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(deleted.notebook);

    // Undo возвращает ровно прежнее состояние; redo снова удаляет член.
    const restored = apply(deleted, { type: 'undo' }, null);
    expect(restored.notebook).toBe(f.state.notebook);
    const back = apply(restored, { type: 'redo' }, null);
    expect(back.notebook).toBe(deleted.notebook);
  });

  it('удаляет таб-систему каскадом (№19) — поведение прежнего delete-line', () => {
    const f = bandedState();
    const pocket = makePocket();

    const deleted = apply(f.state, { type: 'delete-lines', lineIds: [f.tab.id] }, pocket);

    expect(deleted.notebook.lines.map((l) => l.id)).toEqual([f.bandX.id, f.bandY.id]);
    // Каскад: ни один id содержимого системы не живёт в новой тетради.
    expect(JSON.stringify(deleted.notebook)).not.toContain(f.tab.columns[0].id);
    expect(deleted.history.undo).toHaveLength(1);
    expect(pocket.writes).toHaveLength(1);
    const restored = apply(deleted, { type: 'undo' }, null);
    expect(restored.notebook).toBe(f.state.notebook);
  });

  it('удаляет набор [система, член пары, полоса] одним шагом истории (№26)', () => {
    const f = bandedState();
    const bottom = f.bandX.lines[1];
    if (bottom === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const pocket = makePocket();

    const deleted = apply(
      f.state,
      { type: 'delete-lines', lineIds: [f.tab.id, bottom.id, f.bandY.id] },
      pocket,
    );

    // Жива только полоса X с выжившим верхним членом.
    expect(deleted.notebook.lines).toHaveLength(1);
    const only = deleted.notebook.lines[0];
    if (only === undefined || only.kind !== 'text-band') {
      throw new Error('тест сломан: ожидали полосу в итоговой ленте');
    }
    expect(only.id).toBe(f.bandX.id);
    expect(only.lines.map((m) => m.id)).toEqual([f.bandX.lines[0]?.id]);
    // Весь набор — один undo-шаг (№25): первый undo возвращает всю ленту.
    expect(deleted.history.undo).toHaveLength(1);
    expect(deleted.history.undo[0]).toBe(f.state.notebook);
    expect(pocket.writes).toHaveLength(1);

    const restored = apply(deleted, { type: 'undo' }, null);
    expect(restored.notebook).toBe(f.state.notebook);
    const back = apply(restored, { type: 'redo' }, null);
    expect(back.notebook).toBe(deleted.notebook);
  });

  it('отказ части набора = отказ всего: без мутации, истории и кармана', () => {
    const f = bandedState();
    const top = f.bandX.lines[0];
    if (top === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const pocket = makePocket();

    const refused = apply(
      f.state,
      { type: 'delete-lines', lineIds: [top.id, f.tab.id, 'ghost-line'] },
      pocket,
    );

    expect(refused.warning?.code).toBe('line-not-found');
    expect(refused.notebook).toBe(f.state.notebook); // член не удалён, система цела
    expect(refused.history).toBe(f.state.history); // история не пишется (№25)
    expect(pocket.writes).toHaveLength(0); // карман не тронут (№26)
  });

  it('пустой набор — предупреждение invalid-notebook без мутации', () => {
    const f = bandedState();
    const pocket = makePocket();
    const refused = apply(f.state, { type: 'delete-lines', lineIds: [] }, pocket);
    expect(refused.warning?.code).toBe('invalid-notebook');
    expect(refused.notebook).toBe(f.state.notebook);
    expect(refused.history).toBe(f.state.history);
    expect(pocket.writes).toHaveLength(0);
  });

  it('выделение санитизируется по итогам: выжившие остаются, пустой набор стирается', () => {
    const f = bandedState();
    const top = f.bandX.lines[0];
    const bottom = f.bandX.lines[1];
    if (top === undefined || bottom === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    // Набор выделения шире набора удаления: таб-система и нижний член уходят,
    // верхний член жив — выделение сужается до него (поточечно, как в S2).
    const selected: EditorState = {
      ...f.state,
      selection: { kind: 'lines', lineIds: [top.id, bottom.id, f.tab.id] },
    };
    const deleted = apply(selected, { type: 'delete-lines', lineIds: [bottom.id, f.tab.id] }, null);
    expect(deleted.selection).toEqual({ kind: 'lines', lineIds: [top.id] });

    // Все выделенные удалены — «призрачное» меню не доходит до экрана: null.
    const wiped = apply(deleted, { type: 'delete-lines', lineIds: [top.id] }, null);
    expect(wiped.selection).toBeNull();
  });

  it('в режиме чтения delete-lines заглушен гейтингом (№40)', () => {
    const f = bandedState();
    const top = f.bandX.lines[0];
    if (top === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const readState: EditorState = { ...f.state, mode: 'read' };
    const pocket = makePocket();
    const s = apply(readState, { type: 'delete-lines', lineIds: [top.id] }, pocket);
    expect(s).toBe(readState); // состояние не менялось вовсе — ввод игнорируется
    expect(pocket.writes).toHaveLength(0);
  });
});

describe('новые интенты строк: история, redo и гейтинг (№25, №37, №40)', () => {
  it('каждый новый интент пишет ровно один undo-шаг и обрывает redo-ветку (№25, №37)', () => {
    for (const kind of [0, 1, 2] as const) {
      const f = threeLineState();
      const pocket = makePocket();
      // Прошлое в истории: мутация + undo — redo-ветка жива.
      let s = apply(
        f.state,
        {
          type: 'insert-note',
          lineId: f.tabA.id,
          columnId: f.tabA.columns[0].id,
          stringIndex: 0,
          fret: 4,
        },
        pocket,
      );
      s = apply(s, { type: 'undo' }, pocket);
      expect(canRedo(s.history)).toBe(true);
      const undoBefore = s.history.undo.length;

      const next = apply(s, stage6Intents(f)[kind], pocket);
      expect(next.warning).toBeNull();
      expect(next.history.redo).toEqual([]); // новая мутация обрывает redo (№37)
      expect(next.history.undo).toHaveLength(undoBefore + 1); // ровно один шаг (№25)
      expect(next.history.undo[next.history.undo.length - 1]).toBe(s.notebook);
      expect(pocket.writes).toHaveLength(3); // нота + undo-откат + новая мутация
    }
  });

  it('смешанные новые интенты держат глубину ≤ 3 (№25): вытеснение и ровно три undo', () => {
    const f = threeLineState();
    const pocket = makePocket();
    let s = f.state;
    s = apply(s, { type: 'move-line', lineId: f.tabB.id, toPosition: 0 }, pocket);
    const n1 = s.notebook;
    s = apply(s, { type: 'move-line', lineId: f.text.id, toPosition: 0 }, pocket);
    const n2 = s.notebook;
    s = apply(s, { type: 'delete-line', lineId: f.tabB.id }, pocket);
    const n3 = s.notebook;
    s = apply(
      s,
      {
        type: 'delete-selected-columns',
        lineId: f.tabA.id,
        columnIds: [f.tabA.columns[0].id, f.tabA.columns[1].id],
      },
      pocket,
    );

    expect(s.history.undo).toHaveLength(MAX_HISTORY_DEPTH); // старейший вытеснен (№25)
    // Ровно три undo: n4 → n3 → n2 → n1; четвёртый — no-op.
    let cur = s;
    const restores: Notebook[] = [];
    for (let i = 0; i < 4; i++) {
      const prev = cur;
      cur = apply(cur, { type: 'undo' }, pocket);
      if (cur !== prev) {
        restores.push(cur.notebook);
      }
    }
    expect(restores).toEqual([n3, n2, n1]);
    expect(cur.notebook).toBe(n1);
    // Такт одним шагом: первый undo возвращает обе колонки (атомарность, №25).
    expect((restores[0].lines[1] as TabLine).columns).toHaveLength(4);
    expect(pocket.writes).toHaveLength(7); // 4 мутации + 3 отката (№26)
  });

  it('в режиме чтения все новые интенты строк заглушены гейтингом (№40)', () => {
    for (const kind of [0, 1, 2] as const) {
      const f = threeLineState();
      const readState: EditorState = { ...f.state, mode: 'read' };
      const pocket = makePocket();
      const s = apply(readState, stage6Intents(f)[kind], pocket);
      expect(s).toBe(readState); // состояние не менялось вовсе — ввод игнорируется
      expect(pocket.writes).toHaveLength(0);
    }
  });
});

describe('выделение и новые интенты строк (ревью ST-5, 5в)', () => {
  it('delete-line стирает выделение удалённой строки', () => {
    const f = threeLineState();
    const selected: EditorState = {
      ...f.state,
      selection: { kind: 'column', lineId: f.tabB.id, columnId: f.tabB.columns[0].id },
    };
    const s = apply(selected, { type: 'delete-line', lineId: f.tabB.id }, null);
    expect(s.selection).toBeNull(); // «призрачное» меню не доходит до экрана
  });

  it('delete-selected-columns стирает выделение удалённой колонки', () => {
    const { state, line } = baseState();
    const selected: EditorState = {
      ...state,
      selection: { kind: 'column', lineId: line.id, columnId: line.columns[1].id },
    };
    const s = apply(
      selected,
      {
        type: 'delete-selected-columns',
        lineId: line.id,
        columnIds: [line.columns[1].id, line.columns[2].id],
      },
      null,
    );
    expect(s.selection).toBeNull();
  });

  it('move-line сохраняет валидное выделение — строка жива после переноса', () => {
    const f = threeLineState();
    const selection = {
      kind: 'cell',
      lineId: f.tabA.id,
      columnId: f.tabA.columns[2].id,
      stringIndex: 1,
    } as const;
    const selected: EditorState = { ...f.state, selection };
    const s = apply(selected, { type: 'move-line', lineId: f.tabA.id, toPosition: 2 }, null);
    expect(s.selection).toEqual(selection);
  });
});

// ─── Детерминизм конвейера (R6, №19; 2-й тур ревью ST-5, находка 7) ─────────

describe('детерминизм конвейера (R6, №19)', () => {
  /**
   * Одна и та же последовательность интентов поверх одного стартового
   * состояния, с одним генератором на весь прогон — как в Entry-экране
   * (модульный idGen). Возвращает конечное состояние.
   */
  function runSequence(state: EditorState, line: TabLine, gen: IdGenerator): EditorState {
    let s = state;
    s = applyIntent(s, { type: 'insert-tab-line', position: 1, columnCount: 3 }, gen).state;
    s = applyIntent(
      s,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 5,
      },
      gen,
    ).state;
    s = applyIntent(s, { type: 'undo' }, gen).state;
    s = applyIntent(s, { type: 'redo' }, gen).state;
    return s;
  }

  it('одинаковые интенты с эквивалентными (свежими) генераторами дают одинаковые тетради', () => {
    const { state, line } = baseState();
    const first = runSequence(state, line, createIdGenerator());
    const second = runSequence(state, line, createIdGenerator());
    // Сквозная нумерация id воспроизводима: сгенерированные id и структура
    // тетради совпадают (детерминированная фабрика id, №19).
    expect(first.notebook).toEqual(second.notebook);
    expect(first.history).toEqual(second.history);
  });

  it('отказ вставки по позиции не сжигает id — повтор с тем же генератором даёт те же id, что и свежий (тур-3 находка 2а)', () => {
    const { state } = baseState();
    const gen = createIdGenerator();
    const refused = applyIntent(
      state,
      { type: 'insert-tab-line', position: 99, columnCount: 1 },
      gen,
    ).state;
    expect(refused.warning?.code).toBe('position-out-of-range');
    expect(refused.notebook).toBe(state.notebook);

    // Позиция валидируется до фабрики: генератор не потрачен — повтор с тем
    // же генератором даёт ровно те же id, что и свежий генератор (tl-2/c-1).
    const continued = applyIntent(
      refused,
      { type: 'insert-tab-line', position: 1, columnCount: 1 },
      gen,
    ).state;
    const fresh = applyIntent(
      refused,
      { type: 'insert-tab-line', position: 1, columnCount: 1 },
      createIdGenerator(),
    ).state;
    const continuedLine = continued.notebook.lines[1] as TabLine;
    const freshLine = fresh.notebook.lines[1] as TabLine;
    expect(continuedLine.id).toBe('tl-2');
    expect(continuedLine.columns.map((c) => c.id)).toEqual(['c-1']);
    expect(freshLine.id).toBe('tl-2');
    expect(freshLine.columns.map((c) => c.id)).toEqual(['c-1']);
    // Идентичность не только по форме: нумерация не сдвинута вовсе.
    expect(continued.notebook).toEqual(fresh.notebook);
    expect(continued.warning).toBeNull(); // повтор успешен — предупреждение снято
  });

  it('отказ вставки текст-строки по позиции тоже не сжигает id (тур-3 находка 2а)', () => {
    const { state } = baseState();
    const gen = createIdGenerator();
    const refused = applyIntent(
      state,
      { type: 'insert-text-line', position: 99, text: 'Проигрыш' },
      gen,
    ).state;
    expect(refused.warning?.code).toBe('position-out-of-range');
    expect(refused.notebook).toBe(state.notebook);

    const continued = applyIntent(
      refused,
      { type: 'insert-text-line', position: 1, text: 'Проигрыш' },
      gen,
    ).state;
    const fresh = applyIntent(
      refused,
      { type: 'insert-text-line', position: 1, text: 'Проигрыш' },
      createIdGenerator(),
    ).state;
    // Генератор не потрачен отказом — id совпадают со свежим генератором.
    expect(continued.notebook).toEqual(fresh.notebook);
  });
});

// ─── Выделение и начальное состояние ────────────────────────────────────────

describe('выделение и initialEditorState', () => {
  it('конвейер не меняет выделение ячейки при успешной мутации', () => {
    const { state, line } = baseState();
    const selected: EditorState = {
      ...state,
      selection: { kind: 'cell', lineId: line.id, columnId: line.columns[0].id, stringIndex: 2 },
    };
    const s = apply(
      selected,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 2,
        fret: 4,
      },
      null,
    );
    expect(s.selection).toEqual(selected.selection);
  });

  it('undo/redo сохраняют валидное выделение (5в: санитизация точечная)', () => {
    const { state, line } = baseState();
    let s = apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 0,
        fret: 2,
      },
      null,
    );
    s = {
      ...s,
      selection: { kind: 'cell', lineId: line.id, columnId: line.columns[0].id, stringIndex: 0 },
    };
    s = apply(s, { type: 'undo' }, null);
    // Цель жива в откате — выделение сохранено (раньше redo сбрасывал целиком).
    expect(s.selection).toEqual({
      kind: 'cell',
      lineId: line.id,
      columnId: line.columns[0].id,
      stringIndex: 0,
    });
    s = apply(s, { type: 'redo' }, null);
    // Симметрично: redo тоже хранит валидное выделение.
    expect(s.selection).toEqual({
      kind: 'cell',
      lineId: line.id,
      columnId: line.columns[0].id,
      stringIndex: 0,
    });
  });

  it('undo стирает висячее выделение — строка не резолвится (5в: симметрия с redo)', () => {
    const { state, line } = baseState();
    const s0 = apply(
      state,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 1,
        fret: 3,
      },
      null,
    );
    const s = apply(
      {
        ...s0,
        selection: { kind: 'column', lineId: 'ghost-line', columnId: 'ghost-column' },
      },
      { type: 'undo' },
      null,
    );
    expect(s.selection).toBeNull();
    expect(line.id).not.toBe('ghost-line');
  });

  it('undo стирает выделение на текст-строке — санитизация требует таб-строку (5f)', () => {
    const { state, line } = baseState();
    const gen = createIdGenerator();
    let nb = state.notebook;
    const textLine = createTextLine('Припев', gen);
    nb = must(insertLine(nb, textLine, 1, gen));
    const withTextLine: EditorState = { ...state, notebook: nb };

    let s = apply(
      withTextLine,
      {
        type: 'insert-note',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: 1,
        fret: 5,
      },
      null,
    );
    // Выделение ссылается на текст-строку: строка резолвится, но не таб.
    s = {
      ...s,
      selection: { kind: 'column', lineId: textLine.id, columnId: textLine.id },
    };
    s = apply(s, { type: 'undo' }, null);
    // Строка жива в откате, но ячеек у текст-строки нет — выделение стирается.
    expect(s.selection).toBeNull();
  });

  it('delete-column стирает выделение удалённой колонки, соседняя живёт (5в: меню-призрак)', () => {
    const { state, line } = baseState();
    const s = apply(
      {
        ...state,
        selection: { kind: 'column', lineId: line.id, columnId: line.columns[0].id },
      },
      { type: 'delete-column', lineId: line.id, columnId: line.columns[0].id },
      null,
    );
    // Удалённая цель не резолвится — меню колонки-призрака не открывается.
    expect(s.selection).toBeNull();
    // Валидная цель при той же мутации сохраняется.
    const s2 = apply(
      {
        ...state,
        selection: { kind: 'column', lineId: line.id, columnId: line.columns[1].id },
      },
      { type: 'delete-column', lineId: line.id, columnId: line.columns[0].id },
      null,
    );
    expect(s2.selection).toEqual({
      kind: 'column',
      lineId: line.id,
      columnId: line.columns[1].id,
    });
  });

  it('санитизация стирает ячейку с stringIndex вне tuning строки (тур-3 находка 1а)', () => {
    const { state, line } = baseState();
    // Страховочный сценарий (сегодня недостижим через UI): ячейка ссылается
    // на струну за пределами tuning — панель ладов не должна над ней висеть.
    const ghostString: EditorState = {
      ...state,
      selection: {
        kind: 'cell',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: line.tuning.length,
      },
    };
    const s = apply(ghostString, { type: 'insert-tab-line', position: 1, columnCount: 1 }, null);
    expect(s.selection).toBeNull();
    // Контроль: валидная ячейка при той же мутации сохраняется.
    const valid: EditorState = {
      ...state,
      selection: {
        kind: 'cell',
        lineId: line.id,
        columnId: line.columns[0].id,
        stringIndex: line.tuning.length - 1,
      },
    };
    const s2 = apply(valid, { type: 'insert-tab-line', position: 1, columnCount: 1 }, null);
    expect(s2.selection).toEqual(valid.selection);
  });

  it('initialEditorState: пустое выделение, нет предупреждений, пустая история', () => {
    const nb = createNotebook('Чистая', createIdGenerator());
    const s = initialEditorState(nb, 'edit');
    expect(s.notebook).toBe(nb);
    expect(s.mode).toBe('edit');
    expect(s.selection).toBeNull();
    expect(s.warning).toBeNull();
    expect(s.history.undo).toEqual([]);
    expect(s.history.redo).toEqual([]);
  });
});

describe('выделение-диапазон колонок (№36, путь 2): санитизация', () => {
  it('успешная мутация сохраняет диапазон из живых колонок', () => {
    const { state, line } = baseState();
    const withRange: EditorState = {
      ...state,
      selection: {
        kind: 'column-range',
        lineId: line.id,
        columnIds: [line.columns[0].id, line.columns[1].id],
      },
    };
    const s = apply(withRange, { type: 'insert-tab-line', position: 1, columnCount: 2 }, null);
    // Чужая строка вставлена — обе колонки диапазона живы, выделение цело:
    // drag-выделение не гаснет от посторонних действий.
    expect(s.selection).toEqual(withRange.selection);
  });

  it('мутация стирает диапазон с колонкой, которой нет в тетради (5в: без призраков)', () => {
    const { state, line } = baseState();
    const ghostRange: EditorState = {
      ...state,
      selection: {
        kind: 'column-range',
        lineId: line.id,
        columnIds: [line.columns[0].id, 'ghost-column'],
      },
    };
    const s = apply(ghostRange, { type: 'insert-tab-line', position: 1, columnCount: 2 }, null);
    // Диапазон жив, только если жива КАЖДАЯ колонка — иначе «Удалить
    // выбранное» удаляло бы по несуществующему id.
    expect(s.selection).toBeNull();
  });

  it('undo стирает диапазон, включавший вставленную колонку (откат — колонок нет)', () => {
    const { state, line } = baseState();
    const s1 = apply(
      state,
      {
        type: 'insert-column',
        lineId: line.id,
        columnId: line.columns[0].id,
        side: 'right',
      },
      null,
    );
    const s1Line = s1.notebook.lines.find((l) => l.id === line.id);
    if (s1Line === undefined || s1Line.kind !== 'tab') {
      throw new Error('тест сломан: строка не читается после вставки колонки');
    }
    // Диапазон захватывает вставленную колонку (s1Line.columns[1]) и соседа.
    const withRange: EditorState = {
      ...s1,
      selection: {
        kind: 'column-range',
        lineId: line.id,
        columnIds: [s1Line.columns[1].id, s1Line.columns[2].id],
      },
    };
    const s2 = apply(withRange, { type: 'undo' }, null);
    // Откат убрал вставленную колонку — диапазон стирается целиком.
    expect(s2.selection).toBeNull();
  });

  it('undo/redo хранят диапазон из живых колонок (санитизация симметрична)', () => {
    const { state, line } = baseState();
    const s1 = apply(
      state,
      {
        type: 'insert-column',
        lineId: line.id,
        columnId: line.columns[0].id,
        side: 'right',
      },
      null,
    );
    const s1Line = s1.notebook.lines.find((l) => l.id === line.id);
    if (s1Line === undefined || s1Line.kind !== 'tab') {
      throw new Error('тест сломан: строка не читается после вставки колонки');
    }
    // Диапазон из колонок, живых в ОБЕХ версиях тетради (до и после вставки).
    const survivors = [s1Line.columns[2].id, s1Line.columns[3].id];
    const withRange: EditorState = {
      ...s1,
      selection: { kind: 'column-range', lineId: line.id, columnIds: survivors },
    };
    const s2 = apply(withRange, { type: 'undo' }, null);
    expect(s2.selection).toEqual({
      kind: 'column-range',
      lineId: line.id,
      columnIds: survivors,
    });
    const s3 = apply(s2, { type: 'redo' }, null);
    expect(s3.selection).toEqual({
      kind: 'column-range',
      lineId: line.id,
      columnIds: survivors,
    });
  });

  it('диапазон на текст-строке стирается — санитизация требует таб-строку', () => {
    const { state, text } = threeLineState();
    const withRange: EditorState = {
      ...state,
      selection: { kind: 'column-range', lineId: text.id, columnIds: [text.id] },
    };
    const s = apply(withRange, { type: 'insert-tab-line', position: 3, columnCount: 1 }, null);
    // Выделение-диапазон к текст-строке не применяется (№36) — стирается.
    expect(s.selection).toBeNull();
  });
});

// ─── Выделение-набор строк (Т2а S2): санитизация ─────────────────────────────

describe('выделение-набор строк (Т2а S2): санитизация', () => {
  it('чужая мутация отбрасывает исчезнувшие строки набора, живые остаются', () => {
    const f = threeLineState();
    const textId = f.text.lines[0].id;
    const selected: EditorState = {
      ...f.state,
      selection: { kind: 'lines', lineIds: [f.tabA.id, textId, f.tabB.id] },
    };
    // Удаление таб-строки (верхнеуровневая строка ленты) — член набора исчезает.
    const s = apply(selected, { type: 'delete-line', lineId: f.tabB.id }, null);
    // Поточечная санитизация (отличие от column-range): набор не стирается
    // целиком — из него уходят только исчезнувшие члены (строка полосы жива).
    expect(s.selection).toEqual({ kind: 'lines', lineIds: [f.tabA.id, textId] });
  });

  it('undo убирает из набора исчезнувшую строку; redo набор не достраивает', () => {
    const f = threeLineState();
    const s1 = apply(f.state, { type: 'insert-tab-line', position: 3, columnCount: 2 }, null);
    const inserted = s1.notebook.lines[3];
    if (inserted === undefined || inserted.kind !== 'tab') {
      throw new Error('тест сломан: строка не вставилась конвейером');
    }
    const selected: EditorState = {
      ...s1,
      selection: { kind: 'lines', lineIds: [f.tabA.id, inserted.id] },
    };
    // Undo откатывает вставку — вставленная строка исчезает из набора.
    const s2 = apply(selected, { type: 'undo' }, null);
    expect(s2.selection).toEqual({ kind: 'lines', lineIds: [f.tabA.id] });
    // Redo возвращает строку в тетрадь, но НЕ в набор: санитизация режет
    // существующее выделение и не помнит отброшенных членов (как у range).
    const s3 = apply(s2, { type: 'redo' }, null);
    expect(s3.selection).toEqual({ kind: 'lines', lineIds: [f.tabA.id] });
  });

  it('опустевший набор стирается: живых членов не осталось', () => {
    const f = threeLineState();
    const selected: EditorState = {
      ...f.state,
      selection: { kind: 'lines', lineIds: [f.tabB.id] },
    };
    const s = apply(selected, { type: 'delete-line', lineId: f.tabB.id }, null);
    expect(s.selection).toBeNull();
  });

  it('валидный набор (таб + строка полосы) переживает чужую мутацию без изменений', () => {
    const f = threeLineState();
    const textId = f.text.lines[0].id;
    const selection = { kind: 'lines', lineIds: [f.tabA.id, textId] } as const;
    const selected: EditorState = { ...f.state, selection };
    const s = apply(selected, { type: 'insert-tab-line', position: 3, columnCount: 2 }, null);
    expect(s.selection).toEqual(selection);
  });
});

// ─── split-text-line (Т2а S5): разделение текст-строки ─────────────────────

describe('split-text-line (Т2а S5): разделение, история, отказы', () => {
  /** Тетрадь с полосой из одной строки в режиме правки (длина — доля или вся ширина). */
  function soloBandState(
    text = 'Припев',
    length?: number,
  ): {
    state: EditorState;
    soloId: string;
  } {
    const gen = createIdGenerator();
    let nb = createNotebook('Тестовая', gen);
    const band = createTextBand([createTextLine(text, gen, length)], gen);
    nb = must(insertLine(nb, band, 0, gen));
    return { state: initialEditorState(nb, 'edit'), soloId: band.lines[0].id };
  }

  /** Тетрадь с полосой-парой (Т2а A3): разделение refusal-цель. */
  function pairBandState(): { state: EditorState; leftId: string; rightId: string } {
    const gen = createIdGenerator();
    let nb = createNotebook('Тестовая', gen);
    const band = createTextBand(
      [createTextLine('Левая', gen, 0.4), createTextLine('Правая', gen, 0.6)],
      gen,
    );
    nb = must(insertLine(nb, band, 0, gen));
    return {
      state: initialEditorState(nb, 'edit'),
      leftId: band.lines[0].id,
      rightId: band.lines[1].id,
    };
  }

  it('успешное разделение: текст в левой, правая пустая полноценная; один undo-шаг и один карман (№25, №26)', () => {
    const { state, soloId } = soloBandState();
    const pocket = makePocket();
    const after = apply(state, { type: 'split-text-line', lineId: soloId }, pocket);
    expect(after.warning).toBeNull();
    // В полосе ровно 2 строки: левая — тот же id и весь текст, правая —
    // пустая полноценная (свежий id, своя доля длины 0.5).
    const band = after.notebook.lines[0] as TextBand;
    expect(band.lines).toHaveLength(2);
    const [left, right] = band.lines;
    expect(left.id).toBe(soloId);
    expect(left.text).toBe('Припев');
    expect(left.length).toBe(0.5);
    expect(right.text).toBe('');
    expect(right.length).toBe(0.5);
    // Ровно один undo-шаг (№25) и один эффект кармана (№26).
    expect(canUndo(after.history)).toBe(true);
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(after.notebook);
  });

  it('undo возвращает полосу к одной строке, redo повторяет разделение (№25, №37)', () => {
    const { state, soloId } = soloBandState();
    const split = apply(state, { type: 'split-text-line', lineId: soloId }, makePocket());
    const undone = apply(split, { type: 'undo' }, makePocket());
    // Откат — снимок до мутации: полоса-одиночка без поля длины.
    expect(undone.notebook).toBe(state.notebook);
    const band = undone.notebook.lines[0] as TextBand;
    expect(band.lines).toHaveLength(1);
    expect(band.lines[0].id).toBe(soloId);
    expect(band.lines[0].text).toBe('Припев');
    expect('length' in band.lines[0]).toBe(false);
    // Redo — ровно один шаг: восстановлен тот же разделённый вид.
    const redone = apply(undone, { type: 'redo' }, makePocket());
    expect(redone.notebook).toBe(split.notebook);
  });

  it('все четыре отказа: предупреждение без мутации, истории и кармана', () => {
    const { state: solo } = soloBandState();
    const { state: three, tabA } = threeLineState();
    const { state: pair, leftId, rightId } = pairBandState();
    const { state: short, soloId: shortId } = soloBandState('мало', 0.4);
    const cases: readonly {
      readonly state: EditorState;
      readonly lineId: string;
      readonly code: 'line-not-found' | 'line-not-text' | 'band-full' | 'too-short-to-split';
    }[] = [
      { state: solo, lineId: 'tx-мёртвый', code: 'line-not-found' },
      { state: three, lineId: tabA.id, code: 'line-not-text' },
      { state: pair, lineId: leftId, code: 'band-full' },
      { state: pair, lineId: rightId, code: 'band-full' },
      { state: short, lineId: shortId, code: 'too-short-to-split' },
    ];
    for (const { state, lineId, code } of cases) {
      const pocket = makePocket();
      const result = applyIntent(state, { type: 'split-text-line', lineId }, createIdGenerator());
      expect(result.state.warning?.code).toBe(code);
      // Тетрадь, история и карман не тронуты (отказ не пишет историю).
      expect(result.state.notebook).toBe(state.notebook);
      expect(result.state.history).toBe(state.history);
      expect(result.effects).toHaveLength(0);
      expect(pocket.writes).toHaveLength(0);
    }
  });

  it('отказ разделения не сжигает id (№19): продолжение тем же генератором = свежий генератор', () => {
    const { state } = soloBandState();
    const gen = createIdGenerator();
    const refused = applyIntent(
      state,
      { type: 'split-text-line', lineId: 'tx-мёртвый' },
      gen,
    ).state;
    expect(refused.warning?.code).toBe('line-not-found');
    // Отказ не потратил ни одного id — вставка тем же генератором даёт ровно
    // ту же нумерацию, что и свежий (детерминированная фабрика id, №19).
    const continued = applyIntent(
      refused,
      { type: 'insert-text-line', position: 1, text: 'Кода' },
      gen,
    ).state;
    const fresh = applyIntent(
      refused,
      { type: 'insert-text-line', position: 1, text: 'Кода' },
      createIdGenerator(),
    ).state;
    expect(continued.notebook).toEqual(fresh.notebook);
    expect(continued.warning).toBeNull();
  });

  it('выделение строки переживает разделение — левая жива (санитизация 5в)', () => {
    const { state, soloId } = soloBandState();
    const selection = { kind: 'lines', lineIds: [soloId] } as const;
    const selected: EditorState = { ...state, selection };
    const after = apply(selected, { type: 'split-text-line', lineId: soloId }, makePocket());
    expect(after.selection).toEqual(selection);
  });
});

// ─── edit-text-line: правка текста текст-строки (Т2а S8) ────────────────────

describe('edit-text-line: правка текста текст-строки (Т2а S8)', () => {
  it('меняет текст одним шагом истории: снимок до мутации, один карман (№25, №26)', () => {
    const f = bandedState();
    const top = f.bandX.lines[0];
    if (top === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const pocket = makePocket();

    const edited = apply(
      f.state,
      { type: 'edit-text-line', lineId: top.id, text: 'верх правленый' },
      pocket,
    );

    // Текст изменён, id строки и сосед не тронуты, длина не заведена (Т2а §2).
    const band = edited.notebook.lines[0];
    if (band === undefined || band.kind !== 'text-band') {
      throw new Error('тест сломан: ожидали полосу первой строкой');
    }
    expect(band.lines[0]).toMatchObject({ id: top.id, text: 'верх правленый' });
    expect(band.lines[0]?.length).toBeUndefined();
    expect(band.lines[1]?.text).toBe('низ');
    // Один интент = один шаг истории и один эффект кармана (№26).
    expect(edited.history.undo).toHaveLength(1);
    expect(edited.history.undo[0]).toBe(f.state.notebook);
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(edited.notebook);
  });

  it('undo возвращает прежний текст, redo возвращает правленый (№25, №37)', () => {
    const f = bandedState();
    const top = f.bandX.lines[0];
    if (top === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const edited = apply(
      f.state,
      { type: 'edit-text-line', lineId: top.id, text: 'второй вариант' },
      null,
    );

    const undone = apply(edited, { type: 'undo' }, null);
    const bandUndone = undone.notebook.lines[0];
    if (bandUndone === undefined || bandUndone.kind !== 'text-band') {
      throw new Error('тест сломан: ожидали полосу после undo');
    }
    expect(bandUndone.lines[0]?.text).toBe('верх');

    const redone = apply(undone, { type: 'redo' }, null);
    const bandRedone = redone.notebook.lines[0];
    if (bandRedone === undefined || bandRedone.kind !== 'text-band') {
      throw new Error('тест сломан: ожидали полосу после redo');
    }
    expect(bandRedone.lines[0]?.text).toBe('второй вариант');
  });

  it('пустой после trim — отказ empty-text: тетрадь, история и карман не тронуты', () => {
    const f = bandedState();
    const top = f.bandX.lines[0];
    if (top === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const pocket = makePocket();

    for (const empty of ['', '   ']) {
      const refused = apply(
        f.state,
        { type: 'edit-text-line', lineId: top.id, text: empty },
        pocket,
      );
      expect(refused.warning?.code).toBe('empty-text');
      expect(refused.notebook).toBe(f.state.notebook);
      expect(refused.history).toBe(f.state.history);
    }
    expect(pocket.writes).toHaveLength(0);
  });

  it('неизменённый текст — no-op: без undo-шага и кармана (ADR-0007, решение 3)', () => {
    const f = bandedState();
    const top = f.bandX.lines[0];
    if (top === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const pocket = makePocket();

    const noop = apply(f.state, { type: 'edit-text-line', lineId: top.id, text: 'верх' }, pocket);

    // «Мутации нет» сквозь весь конвейер: состояние возвращено как есть.
    expect(noop).toBe(f.state);
    expect(pocket.writes).toHaveLength(0);
  });

  it('гейтинг чтения (№40): правка текста игнорируется в режиме чтения', () => {
    const f = bandedState();
    const top = f.bandX.lines[0];
    if (top === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const readState: EditorState = { ...f.state, mode: 'read' };
    const s = apply(
      readState,
      { type: 'edit-text-line', lineId: top.id, text: 'не пройдёт' },
      null,
    );
    expect(s).toBe(readState);
    expect(s.warning).toBeNull();
  });

  it('правка текста колонок не регрессирует: edit-column-text тем же конвейером', () => {
    const { state, line } = baseState();
    const pocket = makePocket();
    const added = apply(
      state,
      { type: 'add-column-text', lineId: line.id, columnId: line.columns[0].id, text: 'было' },
      pocket,
    );
    const addedTexts = (added.notebook.lines[0] as TabLine).texts;
    const textId = addedTexts.find((t) => t.columnId === line.columns[0].id)?.id;
    if (textId === undefined) {
      throw new Error('тест сломан: текст колонки не добавился');
    }
    const edited = apply(
      added,
      { type: 'edit-column-text', lineId: line.id, textId, text: 'стало' },
      pocket,
    );
    // id текста сохранён (№27), содержимое изменено; шагов истории два —
    // по одному на каждый интент.
    const texts = (edited.notebook.lines[0] as TabLine).texts.filter(
      (t) => t.columnId === line.columns[0].id,
    );
    expect(texts).toHaveLength(1);
    expect(texts[0]).toMatchObject({ id: textId, text: 'стало' });
    expect(edited.history.undo).toHaveLength(2);
    expect(pocket.writes).toHaveLength(2);
    // Undo возвращает прежний текст колонки.
    const undone = apply(edited, { type: 'undo' }, null);
    const undoneText = (undone.notebook.lines[0] as TabLine).texts.find(
      (t) => t.columnId === line.columns[0].id,
    );
    expect(undoneText?.text).toBe('было');
  });
});

// ─── merge-text-lines (Т2а S6): объединение, история, отказы ────────────────

describe('merge-text-lines (Т2а S6): объединение, история, отказы', () => {
  /** Тетрадь «пара 0.25+0.35 (0) / одиночка 0.5 (1) / одиночка 0.5 (2)» в правке. */
  function mergeState(): {
    state: EditorState;
    leftId: string;
    rightId: string;
    topId: string;
    bottomId: string;
  } {
    const gen = createIdGenerator();
    let nb = createNotebook('Тестовая', gen);
    const pair = createTextBand(
      [createTextLine('Левая', gen, 0.25), createTextLine('Правая', gen, 0.35)],
      gen,
    );
    const top = createTextBand([createTextLine('Верхняя', gen, 0.5)], gen);
    const bottom = createTextBand([createTextLine('Нижняя', gen, 0.5)], gen);
    nb = must(insertLine(nb, pair, 0, gen));
    nb = must(insertLine(nb, top, 1, gen));
    nb = must(insertLine(nb, bottom, 2, gen));
    return {
      state: initialEditorState(nb, 'edit'),
      leftId: pair.lines[0].id,
      rightId: pair.lines[1].id,
      topId: top.lines[0].id,
      bottomId: bottom.lines[0].id,
    };
  }

  it('горизонталь: один undo-шаг и один карман (№25, №26); тексты через \\n, сумма длин', () => {
    const { state, leftId, rightId } = mergeState();
    const pocket = makePocket();
    const after = apply(state, { type: 'merge-text-lines', lineIds: [leftId, rightId] }, pocket);
    expect(after.warning).toBeNull();
    const band = after.notebook.lines[0] as TextBand;
    expect(band.lines).toHaveLength(1);
    expect(band.lines[0].id).toBe(leftId);
    expect(band.lines[0].text).toBe('Левая\nПравая');
    expect(band.lines[0].length).toBe(0.6);
    // Ровно один undo-шаг (№25) и один эффект кармана (№26).
    expect(canUndo(after.history)).toBe(true);
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(after.notebook);
  });

  it('вертикаль: одиночки сливаются на месте верхней; undo/redo симметричны (№25, №37)', () => {
    const { state, topId, bottomId } = mergeState();
    const merged = apply(
      state,
      { type: 'merge-text-lines', lineIds: [bottomId, topId] }, // порядок списка не важен
      makePocket(),
    );
    expect(merged.warning).toBeNull();
    expect(merged.notebook.lines).toHaveLength(2);
    const band = merged.notebook.lines[1] as TextBand;
    expect(band.lines[0].id).toBe(topId);
    expect(band.lines[0].text).toBe('Верхняя\nНижняя');
    expect(band.lines[0].length).toBe(0.5); // общая доля набора (критерий 3б)
    // Откат — снимок до мутации; redo — ровно тот же объединённый вид (№37).
    const undone = apply(merged, { type: 'undo' }, makePocket());
    expect(undone.notebook).toBe(state.notebook);
    const redone = apply(undone, { type: 'redo' }, makePocket());
    expect(redone.notebook).toBe(merged.notebook);
  });

  it('отказы: предупреждение по конкретному критерию без мутации, истории и кармана', () => {
    const f = mergeState();
    const three = threeLineState();
    const cases: readonly {
      readonly state: EditorState;
      readonly lineIds: readonly string[];
      readonly code: ModelErrorCode;
    }[] = [
      { state: f.state, lineIds: [], code: 'lines-not-mergeable' }, // пустой список
      { state: f.state, lineIds: [f.leftId], code: 'lines-not-mergeable' }, // одна строка
      { state: f.state, lineIds: [f.leftId, f.leftId], code: 'lines-not-mergeable' }, // дубли
      { state: f.state, lineIds: [f.leftId, 'tx-мёртвый'], code: 'lines-not-mergeable' }, // неизвестный
      {
        state: f.state,
        lineIds: [f.leftId, f.topId], // подряд, колонка одна, доли 0.25 ≠ 0.5
        code: 'merge-length-mismatch',
      },
      {
        state: f.state,
        lineIds: [f.leftId, f.rightId, f.topId], // угол: колонки 0, 0.25, 0
        code: 'merge-not-aligned',
      },
      {
        state: three.state,
        lineIds: [three.tabA.id, three.text.lines[0].id], // таб-строка в списке
        code: 'line-not-text',
      },
    ];
    for (const { state, lineIds, code } of cases) {
      const pocket = makePocket();
      const result = applyIntent(state, { type: 'merge-text-lines', lineIds }, createIdGenerator());
      expect(result.state.warning?.code).toBe(code);
      // Тетрадь, история и карман не тронуты (отказ не пишет историю).
      expect(result.state.notebook).toBe(state.notebook);
      expect(result.state.history).toBe(state.history);
      expect(result.effects).toHaveLength(0);
      expect(pocket.writes).toHaveLength(0);
    }
  });

  it('выделение переживает объединение: выжившая левая остаётся в наборе (санитизация 5в)', () => {
    const { state, leftId, rightId } = mergeState();
    const selection = { kind: 'lines', lineIds: [leftId, rightId] } as const;
    const selected: EditorState = { ...state, selection };
    const after = apply(selected, { type: 'merge-text-lines', lineIds: [leftId, rightId] }, null);
    // Правая строка исчезла — набор санитизируется поточечно, левая жива.
    expect(after.selection).toEqual({ kind: 'lines', lineIds: [leftId] });
  });
});

// ─── resize-text-line (Т2а S7): изменение длины текст-строки ────────────────

describe('resize-text-line (Т2а S7): размер, история, отказы', () => {
  /** Полоса «лево 0.4» + «право 0.6» в режиме правки. */
  function pairBandState(): {
    state: EditorState;
    leftId: string;
    rightId: string;
  } {
    const gen = createIdGenerator();
    let nb = createNotebook('Тестовая', gen);
    const band = createTextBand(
      [createTextLine('Левая', gen, 0.4), createTextLine('Правая', gen, 0.6)],
      gen,
    );
    nb = must(insertLine(nb, band, 0, gen));
    return {
      state: initialEditorState(nb, 'edit'),
      leftId: band.lines[0].id,
      rightId: band.lines[1].id,
    };
  }

  /** Одиночная текст-строка 0.5 в режиме правки. */
  function soloBandState(): { state: EditorState; soloId: string } {
    const gen = createIdGenerator();
    let nb = createNotebook('Тестовая', gen);
    const band = createTextBand([createTextLine('Соло', gen, 0.5)], gen);
    nb = must(insertLine(nb, band, 0, gen));
    return { state: initialEditorState(nb, 'edit'), soloId: band.lines[0].id };
  }

  it('commit драга: длина меняется одним шагом — один undo и один карман (№25, №26)', () => {
    const { state, leftId } = pairBandState();
    const pocket = makePocket();
    const after = apply(state, { type: 'resize-text-line', lineId: leftId, length: 0.3 }, pocket);
    expect(after.warning).toBeNull();
    const band = after.notebook.lines[0] as TextBand;
    expect(band.lines[0].length).toBe(0.3);
    // Сосед (A4): правая скользит рендером, в модели — та же доля.
    expect(band.lines[1].length).toBe(0.6);
    // Ровно один undo-шаг (№25) и один эффект кармана (№26).
    expect(canUndo(after.history)).toBe(true);
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(after.notebook);
  });

  it('undo возвращает исходную тетрадь, redo повторяет размер (№25, №37)', () => {
    const { state, leftId } = pairBandState();
    const pocket = makePocket();
    const resized = apply(state, { type: 'resize-text-line', lineId: leftId, length: 0.3 }, pocket);
    const undone = apply(resized, { type: 'undo' }, makePocket());
    expect(undone.notebook).toBe(state.notebook);
    const redone = apply(undone, { type: 'redo' }, makePocket());
    expect(redone.notebook).toBe(resized.notebook);
    expect((redone.notebook.lines[0] as TextBand).lines[0].length).toBe(0.3);
  });

  it('no-op: длина без изменений — ни истории, ни кармана, состояние как было (ADR-0007)', () => {
    const { state, soloId } = soloBandState();
    const pocket = makePocket();
    const after = apply(state, { type: 'resize-text-line', lineId: soloId, length: 0.5 }, pocket);
    expect(after).toBe(state); // конвейер вернул состояние как есть
    expect(pocket.writes).toHaveLength(0);
    expect(canUndo(after.history)).toBe(false);
    // И эквивалент «нет поля = 1»: строка 0.5 → 1 — реальная мутация.
    const grown = apply(
      state,
      { type: 'resize-text-line', lineId: soloId, length: 1 },
      makePocket(),
    );
    expect(grown).not.toBe(state);
    expect((grown.notebook.lines[0] as TextBand).lines[0].length).toBeUndefined();
  });

  it('отказы: предупреждение без мутации, истории и кармана', () => {
    const { state: solo, soloId } = soloBandState();
    const { state: pair, leftId, rightId } = pairBandState();
    const gen = createIdGenerator();
    let nb = createNotebook('Тестовая', gen);
    const tab = createTabLine(2, gen);
    nb = must(insertLine(nb, tab, 0, gen));
    const withTab = initialEditorState(nb, 'edit');
    const cases: readonly {
      readonly state: EditorState;
      readonly intent: EditorIntent;
      readonly code: 'line-not-found' | 'line-not-text' | 'invalid-length';
    }[] = [
      {
        state: solo,
        intent: { type: 'resize-text-line', lineId: 'tx-мёртвый', length: 0.5 },
        code: 'line-not-found',
      },
      {
        state: withTab,
        intent: { type: 'resize-text-line', lineId: tab.id, length: 0.5 },
        code: 'line-not-text',
      },
      {
        state: solo,
        intent: { type: 'resize-text-line', lineId: soloId, length: 0.2 },
        code: 'invalid-length', // ниже минимума A8
      },
      {
        state: solo,
        intent: { type: 'resize-text-line', lineId: soloId, length: 1.5 },
        code: 'invalid-length', // за краем документа
      },
      {
        state: pair,
        intent: { type: 'resize-text-line', lineId: leftId, length: 0.5 },
        code: 'invalid-length', // 0.5 + 0.6 соседа > 1 (кламп соседа, A4)
      },
      {
        state: pair,
        intent: { type: 'resize-text-line', lineId: rightId, length: Number.NaN },
        code: 'invalid-length',
      },
    ];
    for (const { state, intent, code } of cases) {
      const pocket = makePocket();
      const result = applyIntent(state, intent, createIdGenerator());
      expect(result.state.warning?.code).toBe(code);
      expect(result.state.notebook).toBe(state.notebook);
      expect(result.state.history).toBe(state.history);
      expect(result.effects).toHaveLength(0);
      expect(pocket.writes).toHaveLength(0);
    }
  });

  it('гейтинг чтения (№40): интент размера игнорируется без предупреждения', () => {
    const { state, soloId } = soloBandState();
    const read: EditorState = { ...state, mode: 'read' };
    const result = applyIntent(
      read,
      { type: 'resize-text-line', lineId: soloId, length: 0.8 },
      createIdGenerator(),
    );
    expect(result.state).toBe(read);
    expect(result.effects).toHaveLength(0);
    expect(result.state.warning).toBeNull();
  });

  it('выделение строки переживает изменение размера (санитизация 5в)', () => {
    const { state, leftId } = pairBandState();
    const selection = { kind: 'lines', lineIds: [leftId] } as const;
    const selected: EditorState = { ...state, selection };
    const after = apply(
      selected,
      { type: 'resize-text-line', lineId: leftId, length: 0.3 },
      makePocket(),
    );
    expect(after.selection).toEqual(selection);
  });

  it('граница клампов соседа включена: ровно 1 на пару — успех (A4, §2)', () => {
    const { state, leftId } = pairBandState(); // 0.4 + 0.6 = 1
    const pocket = makePocket();
    const after = apply(state, { type: 'resize-text-line', lineId: leftId, length: 0.4 }, pocket);
    expect(after.warning).toBeNull();
    expect(after).toBe(state); // 0.4 = текущая — no-op, та же ссылка
  });
});

// ─── Буфер сессии (Т6): copy-columns / replace-columns ──────────────────────

describe('буфер сессии (Т6: copy-columns / replace-columns)', () => {
  /**
   * Фикстура «две таб-строки» в режиме правки: первая — 4 колонки (аккорд
   * из двух нот во второй, тексты на 0/1/2), вторая — 2 пустые колонки.
   * gen возвращается наружу: повторная вставка идёт по ОДНОМУ gen'у —
   * та же сессионная нумерация, что в проде (№19).
   */
  function clipState(): {
    state: EditorState;
    a: TabLine;
    b: TabLine;
    gen: ReturnType<typeof createIdGenerator>;
  } {
    const gen = createIdGenerator();
    let nb = createNotebook('Буфер', gen);
    const a = createTabLine(4, gen);
    const b = createTabLine(2, gen);
    nb = must(insertLine(nb, a, 0, gen));
    nb = must(insertLine(nb, b, 1, gen));
    nb = must(insertNote(nb, { lineId: a.id, columnId: a.columns[1]!.id, stringIndex: 0 }, 3, gen));
    nb = must(insertNote(nb, { lineId: a.id, columnId: a.columns[1]!.id, stringIndex: 1 }, 5, gen));
    nb = must(addColumnText(nb, a.id, a.columns[0]!.id, 'Тк1', gen));
    nb = must(addColumnText(nb, a.id, a.columns[1]!.id, 'Тк2', gen));
    nb = must(addColumnText(nb, a.id, a.columns[2]!.id, 'Тк3', gen));
    return { state: initialEditorState(nb, 'edit'), a, b, gen };
  }

  /** Таб-буфер состояния или падение теста. */
  function tabClip(state: EditorState): Extract<NonNullable<EditorClipboard>, { kind: 'tab' }> {
    if (state.clipboard === null || state.clipboard.kind !== 'tab') {
      throw new Error('ожидали таб-буфер');
    }
    return state.clipboard;
  }

  it('copy-columns кладёт снимок в буфер: тетрадь той же ссылкой, ни undo-шага, ни кармана', () => {
    const { state, a } = clipState();
    const pocket = makePocket();
    const next = apply(
      state,
      { type: 'copy-columns', lineId: a.id, columnIds: [a.columns[2]!.id, a.columns[1]!.id] },
      pocket,
    );
    // Буфер: вид 'tab', колонки в ПОРЯДКЕ ИСТОЧНИКА (вход задом наперёд),
    // тексты — только колонок диапазона (Тк1 чужой — не попал).
    const clip = tabClip(next);
    const source = state.notebook.lines[0] as TabLine;
    expect(clip.columns.map((c) => c.id)).toEqual([source.columns[1]!.id, source.columns[2]!.id]);
    expect(clip.columns[0]!.notes).toBe(source.columns[1]!.notes); // снимок, не клон
    expect(clip.texts.map((t) => t.text)).toEqual(['Тк2', 'Тк3']);
    expect(
      clip.texts.every(
        (t) => t.columnId === clip.columns[0]!.id || t.columnId === clip.columns[1]!.id,
      ),
    ).toBe(true);
    // «Мутации нет» сквозь конвейер: тетрадь той же ссылкой, история пуста,
    // карман молчит (№25, №26) — буфер сессии, не тетрадь (ТЗ-7 §Т6).
    expect(next.notebook).toBe(state.notebook);
    expect(next.history.undo).toHaveLength(0);
    expect(next.history.redo).toEqual([]);
    expect(pocket.writes).toHaveLength(0);
    expect(next.warning).toBeNull();
  });

  it('успешное копирование снимает прежнее предупреждение, отказ кладёт новое и буфер не трогает', () => {
    const { state, a } = clipState();
    // Прежнее предупреждение: черта поверх ноты — barline-column-not-empty.
    const warned = apply(
      state,
      { type: 'set-barline', lineId: a.id, columnId: a.columns[1]!.id },
      null,
    );
    expect(warned.warning?.code).toBe('barline-column-not-empty');
    const copied = apply(
      warned,
      { type: 'copy-columns', lineId: a.id, columnIds: [a.columns[0]!.id] },
      null,
    );
    expect(copied.warning).toBeNull();
    expect(copied.clipboard?.kind).toBe('tab');
    // Отказ (мёртвая строка): предупреждение, буфер — прежняя ссылка.
    const refused = apply(
      copied,
      { type: 'copy-columns', lineId: 'tl-мёртвый', columnIds: [a.columns[0]!.id] },
      null,
    );
    expect(refused.warning?.code).toBe('line-not-found');
    expect(refused.clipboard).toBe(copied.clipboard);
    // Пустой список: отказ invalid-notebook, буфер не тронут.
    const empty = apply(copied, { type: 'copy-columns', lineId: a.id, columnIds: [] }, null);
    expect(empty.warning?.code).toBe('invalid-notebook');
    expect(empty.clipboard).toBe(copied.clipboard);
  });

  it('replace-columns: атомарная замена клонами со свежими id — один undo-шаг и один карман', () => {
    const { state, a, b } = clipState();
    const pocket = makePocket();
    const copied = apply(
      state,
      { type: 'copy-columns', lineId: a.id, columnIds: [a.columns[1]!.id] },
      pocket,
    );
    const replaced = apply(
      copied,
      {
        type: 'replace-columns',
        lineId: b.id,
        columnIds: [b.columns[0]!.id, b.columns[1]!.id],
      },
      pocket,
    );
    expect(replaced.warning).toBeNull();
    const lineA = replaced.notebook.lines[0] as TabLine;
    const lineB = replaced.notebook.lines[1] as TabLine;
    // Диапазон из двух заменён одним клоном фрагмента.
    expect(lineB.columns).toHaveLength(1);
    const clone = lineB.columns[0]!;
    const source = lineA.columns[1]!;
    expect(clone.id).not.toBe(source.id);
    // Ноты пережили клон: лады те же, id — свежие (№19).
    expect(clone.notes.map((n) => n.fret)).toEqual([3, 5]);
    for (const note of clone.notes) {
      expect(source.notes.some((n) => n.id === note.id)).toBe(false);
    }
    // Текст перепривязан на клон: свежий id, columnId клона, содержимое то же.
    expect(lineB.texts).toHaveLength(1);
    expect(lineB.texts[0]!.columnId).toBe(clone.id);
    expect(lineB.texts[0]!.text).toBe('Тк2');
    expect(lineB.texts[0]!.id).not.toBe(lineA.texts[1]!.id);
    // Строка-источник не задета.
    expect(lineA.columns).toHaveLength(4);
    expect(lineA.texts).toHaveLength(3);
    // Ровно один undo-шаг (№25) и один эффект кармана (№26); копирование
    // слот не занимало, поэтому в истории ровно один снимок — до замены.
    expect(replaced.history.undo).toHaveLength(1);
    expect(replaced.history.undo[0]).toBe(copied.notebook);
    expect(pocket.writes).toHaveLength(1);
    expect(pocket.writes[0]).toBe(replaced.notebook);
    // Применение буфер не трогает: снимок носит исходные id — повтор возможен.
    expect(replaced.clipboard).toBe(copied.clipboard);
    expect(tabClip(replaced).columns[0]!.id).toBe(source.id);
    expect(validateNotebook(replaced.notebook).ok).toBe(true);
  });

  it('повторная вставка того же снимка даёт свежие id без конфликтов (№19)', () => {
    const { state, a, b, gen } = clipState();
    const copied = apply(
      state,
      { type: 'copy-columns', lineId: a.id, columnIds: [a.columns[1]!.id] },
      null,
    );
    // Обе замены одним сессионным gen'ом (прод-семантика): id продолжают
    // сквозную нумерацию, второй прогон конфликтов не даёт.
    const first = applyIntent(
      copied,
      { type: 'replace-columns', lineId: b.id, columnIds: [b.columns[0]!.id] },
      gen,
    );
    expect(first.state.warning).toBeNull();
    const firstB = first.state.notebook.lines[1] as TabLine;
    const second = applyIntent(
      first.state,
      { type: 'replace-columns', lineId: b.id, columnIds: [firstB.columns[0]!.id] },
      gen,
    );
    expect(second.state.warning).toBeNull();
    const secondB = second.state.notebook.lines[1] as TabLine;
    // У B было 2 колонки, каждый прогон заменяет ровно одну — вторая жива.
    expect(secondB.columns).toHaveLength(2);
    expect(secondB.columns[0]!.id).not.toBe(firstB.columns[0]!.id);
    expect(secondB.columns[0]!.id).not.toBe((state.notebook.lines[0] as TabLine).columns[1]!.id);
    // Клоны двух прогонов различаются во всём: ноты и текст тоже свежие.
    expect(secondB.columns[0]!.notes[0]!.id).not.toBe(firstB.columns[0]!.notes[0]!.id);
    expect(secondB.texts[0]!.id).not.toBe(firstB.texts[0]!.id);
    expect(validateNotebook(second.state.notebook).ok).toBe(true);
  });

  it('тип-гейтинг (ТЗ-7 §Т6): пустой буфер и текст-фрагмент отказывают до мутации', () => {
    const { state, b } = clipState();
    const pocket = makePocket();
    // Пустой буфер: invalid-notebook, тетрадь/история/карман не тронуты.
    const emptyClip = apply(
      state,
      { type: 'replace-columns', lineId: b.id, columnIds: [b.columns[0]!.id] },
      pocket,
    );
    expect(emptyClip.warning?.code).toBe('invalid-notebook');
    expect(emptyClip.notebook).toBe(state.notebook);
    expect(emptyClip.history).toBe(state.history);
    // Текст-фрагмент: clipboard-type-mismatch — кросс-типная вставка
    // запрещена; буфер не тронут (тот же гейт держит меню, Т5).
    const textClip: EditorState = { ...state, clipboard: { kind: 'text', text: 'Припев' } };
    const mismatch = apply(
      textClip,
      { type: 'replace-columns', lineId: b.id, columnIds: [b.columns[0]!.id] },
      pocket,
    );
    expect(mismatch.warning?.code).toBe('clipboard-type-mismatch');
    expect(mismatch.notebook).toBe(textClip.notebook);
    expect(mismatch.history).toBe(textClip.history);
    expect(mismatch.clipboard).toBe(textClip.clipboard);
    expect(pocket.writes).toHaveLength(0);
  });

  it('replace-columns по мёртвым целям — предупреждения без мутации', () => {
    const { state, a, b } = clipState();
    const copied = apply(
      state,
      { type: 'copy-columns', lineId: a.id, columnIds: [a.columns[1]!.id] },
      null,
    );
    const deadLine = apply(
      copied,
      { type: 'replace-columns', lineId: 'tl-мёртвый', columnIds: [a.columns[0]!.id] },
      null,
    );
    expect(deadLine.warning?.code).toBe('line-not-found');
    expect(deadLine.notebook).toBe(copied.notebook);
    expect(deadLine.history).toBe(copied.history);
    const deadColumn = apply(
      copied,
      { type: 'replace-columns', lineId: b.id, columnIds: ['c-мёртвый'] },
      null,
    );
    expect(deadColumn.warning?.code).toBe('column-not-found');
    expect(deadColumn.notebook).toBe(copied.notebook);
    expect(deadColumn.history).toBe(copied.history);
  });

  it('undo откатывает замену, буфер переживает откат (Т6: буфер вне истории №25)', () => {
    const { state, a, b } = clipState();
    const copied = apply(
      state,
      { type: 'copy-columns', lineId: a.id, columnIds: [a.columns[1]!.id] },
      null,
    );
    const replaced = apply(
      copied,
      {
        type: 'replace-columns',
        lineId: b.id,
        columnIds: [b.columns[0]!.id, b.columns[1]!.id],
      },
      null,
    );
    const rolled = apply(replaced, { type: 'undo' }, null);
    expect(rolled.notebook).toBe(copied.notebook);
    expect((rolled.notebook.lines[1] as TabLine).columns).toHaveLength(2);
    // Буфер сессии вне undo-снимков: undo/redo его не трогают (ТЗ-7 §Т6).
    expect(rolled.clipboard).toBe(copied.clipboard);
    const redone = apply(rolled, { type: 'redo' }, null);
    expect(redone.notebook).toBe(replaced.notebook);
    expect(redone.clipboard).toBe(copied.clipboard);
  });

  it('копирование не занимает слот окна истории (№25: мутации ≤ 3)', () => {
    const { state, a, b } = clipState();
    let s = apply(
      state,
      { type: 'copy-columns', lineId: a.id, columnIds: [a.columns[1]!.id] },
      null,
    );
    expect(s.history.undo).toHaveLength(0);
    // Три мутации после копирования: окно полно, снимок исходной вытеснен.
    s = apply(
      s,
      { type: 'insert-column', lineId: b.id, columnId: b.columns[0]!.id, side: 'right' },
      null,
    );
    s = apply(
      s,
      { type: 'insert-column', lineId: b.id, columnId: b.columns[0]!.id, side: 'right' },
      null,
    );
    s = apply(
      s,
      { type: 'insert-column', lineId: b.id, columnId: b.columns[0]!.id, side: 'right' },
      null,
    );
    expect(s.history.undo).toHaveLength(MAX_HISTORY_DEPTH);
    // Ровно три undo — к исходной тетради; буфер при этом жив.
    let cur = s;
    for (let i = 0; i < 3; i++) {
      cur = apply(cur, { type: 'undo' }, null);
    }
    expect(cur.notebook).toBe(state.notebook);
    expect(canUndo(cur.history)).toBe(false);
    expect(cur.clipboard?.kind).toBe('tab');
  });
});

// ─── move-container: перемещение контейнера реструктуризацией (Т2б) ─────────

describe('move-container: перемещение контейнера (Т2б, вариант А)', () => {
  /** Ширина, на которой такт (12 символов: 2 контентные + черта) × 3 влезает
   *  в систему (ёмкость floor(43 · 0.85) = 36), а × 4 — нет: 9 тактов = ровно
   *  3 системы. */
  const WIDTH = 43;

  /** Тетрадь [таб 9 тактов (3 системы), полоса-одиночка, таб 3 такта] в правке. */
  function measuredState(): {
    state: EditorState;
    big: TabLine;
    band: TextBand;
    small: TabLine;
  } {
    const gen = createIdGenerator();
    let nb = createNotebook('Такты', gen);
    const big = createTabLine(9 * 3, gen);
    nb = must(insertLine(nb, big, 0, gen));
    for (let measure = 0; measure < 9; measure += 1) {
      nb = must(setBarline(nb, big.id, big.columns[measure * 3 + 2]!.id));
    }
    const band = createTextBand([createTextLine('Припев', gen)], gen);
    nb = must(insertLine(nb, band, 1, gen));
    const small = createTabLine(3 * 3, gen);
    nb = must(insertLine(nb, small, 2, gen));
    for (let measure = 0; measure < 3; measure += 1) {
      nb = must(setBarline(nb, small.id, small.columns[measure * 3 + 2]!.id));
    }
    return { state: initialEditorState(nb, 'edit'), big, band, small };
  }

  it('вся строка (система 0) — тривиальный moveLine: один undo-шаг, undo возвращает', () => {
    const { state, big, band, small } = measuredState();
    const pocket = makePocket();
    const next = apply(
      state,
      {
        type: 'move-container',
        containerRef: { lineId: big.id, systemOrdinal: 0 },
        targetRef: { before: { lineId: small.id, systemOrdinal: 0 } },
        targetWidthChars: WIDTH,
      },
      pocket,
    );
    expect(next.notebook.lines.map((l) => l.id)).toEqual([band.id, big.id, small.id]);
    expect(next.history.undo).toHaveLength(1); // ровно один шаг истории (№25)
    expect(pocket.writes).toHaveLength(1); // ровно один эффект кармана (№26)
    const back = apply(next, { type: 'undo' }, null);
    expect(back.notebook).toBe(state.notebook); // снимок — та же ссылка (№25)
  });

  it('хвост систем (k=1) встаёт на стык перед другой строкой: одна мутация', () => {
    const { state, big, band, small } = measuredState();
    const pocket = makePocket();
    const next = apply(
      state,
      {
        type: 'move-container',
        containerRef: { lineId: big.id, systemOrdinal: 1 },
        targetRef: { before: { lineId: small.id, systemOrdinal: 0 } },
        targetWidthChars: WIDTH,
      },
      pocket,
    );
    const ids = next.notebook.lines.map((l) => l.id);
    expect(ids).toHaveLength(4);
    expect(ids[0]).toBe(big.id); // голова хранит id строки
    expect(ids[1]).toBe(band.id); // хвост встал на стык — непосредственно перед small
    expect(ids[3]).toBe(small.id);
    const head = next.notebook.lines[0] as TabLine;
    const tail = next.notebook.lines[2] as TabLine;
    expect(tail.id).not.toBe(big.id);
    expect(tail.id.startsWith('tl-')).toBe(true);
    expect(head.columns).toHaveLength(9); // такты 0–2
    expect(tail.columns).toHaveLength(18); // такты 3–8 едут с хвостом (№18)
    expect(layoutTabLine(head, WIDTH).systems).toHaveLength(1);
    expect(layoutTabLine(tail, WIDTH).systems).toHaveLength(2);
    expect(next.history.undo).toHaveLength(1);
    expect(pocket.writes).toHaveLength(1);
    const back = apply(next, { type: 'undo' }, null);
    // undo восстанавливает исходную ГРУППИРОВКУ строк (критерий Т2б §9.2).
    expect(JSON.stringify(back.notebook)).toBe(JSON.stringify(state.notebook));
  });

  it('текст-строка между системами: цель разрезается, вставка перед её хвостом', () => {
    const { state, big, band, small } = measuredState();
    const pocket = makePocket();
    const next = apply(
      state,
      {
        type: 'move-container',
        containerRef: { lineId: band.lines[0]!.id, systemOrdinal: null },
        targetRef: { before: { lineId: big.id, systemOrdinal: 2 } },
        targetWidthChars: WIDTH,
      },
      pocket,
    );
    const ids = next.notebook.lines.map((l) => l.id);
    // big разрезан по системе 2: [голова (2 системы), полоса, хвост (1), small]
    expect(ids).toHaveLength(4);
    expect(ids[0]).toBe(big.id);
    expect(ids[1]).toBe(band.id);
    expect(ids[3]).toBe(small.id);
    const head = next.notebook.lines[0] as TabLine;
    const targetTail = next.notebook.lines[2] as TabLine;
    expect(targetTail.id).not.toBe(big.id);
    expect(layoutTabLine(head, WIDTH).systems).toHaveLength(2);
    expect(layoutTabLine(targetTail, WIDTH).systems).toHaveLength(1);
    expect(next.history.undo).toHaveLength(1);
    const back = apply(next, { type: 'undo' }, null);
    expect(JSON.stringify(back.notebook)).toBe(JSON.stringify(state.notebook));
  });

  it('drop на себя (стык над собственным хвостом) — та же ссылка: мутации нет', () => {
    const { state, big } = measuredState();
    const pocket = makePocket();
    const next = apply(
      state,
      {
        type: 'move-container',
        containerRef: { lineId: big.id, systemOrdinal: 1 },
        targetRef: { before: { lineId: big.id, systemOrdinal: 1 } },
        targetWidthChars: WIDTH,
      },
      pocket,
    );
    expect(next).toBe(state); // конвейер пропустил no-op целиком (ADR-0007, 3)
    expect(pocket.writes).toHaveLength(0);
  });

  it('нечитаемый стык-цель (гонка) — тихая отмена без предупреждения и gen', () => {
    const { state, big } = measuredState();
    const pocket = makePocket();
    const next = apply(
      state,
      {
        type: 'move-container',
        containerRef: { lineId: big.id, systemOrdinal: 1 },
        targetRef: { before: { lineId: 'tl-мёртвый', systemOrdinal: 0 } },
        targetWidthChars: WIDTH,
      },
      pocket,
    );
    expect(next).toBe(state); // план цели — без мутаций и без gen (№19)
    expect(pocket.writes).toHaveLength(0);
  });

  it('член пары переезжает в конец: сосед выживает с id полосы, член — со своим', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Пара', gen);
    const left = createTextLine('Лево', gen);
    const right = createTextLine('Право', gen);
    const pair = createTextBand([left, right], gen);
    nb = must(insertLine(nb, pair, 0, gen));
    const small = createTabLine(3, gen);
    nb = must(insertLine(nb, small, 1, gen));
    const state = initialEditorState(nb, 'edit');
    const pocket = makePocket();
    const next = apply(
      state,
      {
        type: 'move-container',
        containerRef: { lineId: right.id, systemOrdinal: null },
        targetRef: { before: null },
        targetWidthChars: WIDTH,
      },
      pocket,
    );
    // [пара (выжил левый), small, свежая полоса с правым] — 3 строки
    expect(next.notebook.lines).toHaveLength(3);
    expect(next.notebook.lines[1]!.kind).toBe('tab');
    const survivor = next.notebook.lines[0] as TextBand;
    expect(survivor.id).toBe(pair.id); // id полосы сохранён (Т2а S3)
    expect(survivor.lines.map((l) => l.id)).toEqual([left.id]);
    const moved = next.notebook.lines[2] as TextBand;
    expect(moved.kind).toBe('text-band');
    expect(moved.id).not.toBe(pair.id); // свежая полоса (№19)
    expect(moved.lines.map((l) => l.id)).toEqual([right.id]); // id члена жив (№19)
    expect(next.history.undo).toHaveLength(1);
    expect(pocket.writes).toHaveLength(1);
    const back = apply(next, { type: 'undo' }, null);
    expect(JSON.stringify(back.notebook)).toBe(JSON.stringify(nb));
  });

  it('неизвестный контейнер — отказ line-not-found: история и карман не тронуты', () => {
    const { state } = measuredState();
    const pocket = makePocket();
    const next = apply(
      state,
      {
        type: 'move-container',
        containerRef: { lineId: 'tl-мёртвый', systemOrdinal: 1 },
        targetRef: { before: null },
        targetWidthChars: WIDTH,
      },
      pocket,
    );
    expect(next.warning?.code).toBe('line-not-found');
    expect(next.notebook).toBe(state.notebook);
    expect(next.history.undo).toHaveLength(0);
    expect(pocket.writes).toHaveLength(0);
  });

  it('стык 0: хвост систем встаёт на самый верх ленты (легитимный дроп, не гонка)', () => {
    const { state, big, band, small } = measuredState();
    const pocket = makePocket();
    const next = apply(
      state,
      {
        type: 'move-container',
        containerRef: { lineId: big.id, systemOrdinal: 1 },
        targetRef: { before: { lineId: big.id, systemOrdinal: 0 } },
        targetWidthChars: WIDTH,
      },
      pocket,
    );
    const ids = next.notebook.lines.map((l) => l.id);
    // Хвост систем 1–2 встал перед головой: [хвост, голова, полоса, small].
    expect(ids).toHaveLength(4);
    expect(ids[0]).not.toBe(big.id); // свежий хвост наверху
    expect(ids[1]).toBe(big.id); // голова сохранила id строки
    expect(ids[2]).toBe(band.id);
    expect(ids[3]).toBe(small.id);
    const head = next.notebook.lines[1] as TabLine;
    const tail = next.notebook.lines[0] as TabLine;
    expect(head.columns).toHaveLength(9); // такты 0–2
    expect(tail.columns).toHaveLength(18); // такты 3–8 едут с хвостом (№18)
    expect(next.history.undo).toHaveLength(1);
    expect(pocket.writes).toHaveLength(1);
    const back = apply(next, { type: 'undo' }, null);
    expect(JSON.stringify(back.notebook)).toBe(JSON.stringify(state.notebook));
  });

  it('стык 0: вся строка переезжает на самый верх (toPosition = 0)', () => {
    const { state, big, band, small } = measuredState();
    const pocket = makePocket();
    const next = apply(
      state,
      {
        type: 'move-container',
        containerRef: { lineId: small.id, systemOrdinal: 0 },
        targetRef: { before: { lineId: big.id, systemOrdinal: 0 } },
        targetWidthChars: WIDTH,
      },
      pocket,
    );
    expect(next.notebook.lines.map((l) => l.id)).toEqual([small.id, big.id, band.id]);
    expect(next.history.undo).toHaveLength(1); // ровно один шаг истории (№25)
    expect(pocket.writes).toHaveLength(1); // ровно один эффект кармана (№26)
    const back = apply(next, { type: 'undo' }, null);
    expect(back.notebook).toBe(state.notebook); // снимок — та же ссылка (№25)
  });

  it('стык 0: текст-строка переезжает на самый верх', () => {
    const { state, big, band, small } = measuredState();
    const pocket = makePocket();
    const next = apply(
      state,
      {
        type: 'move-container',
        containerRef: { lineId: band.lines[0]!.id, systemOrdinal: null },
        targetRef: { before: { lineId: big.id, systemOrdinal: 0 } },
        targetWidthChars: WIDTH,
      },
      pocket,
    );
    expect(next.notebook.lines.map((l) => l.id)).toEqual([band.id, big.id, small.id]);
    expect(next.history.undo).toHaveLength(1);
    const back = apply(next, { type: 'undo' }, null);
    expect(JSON.stringify(back.notebook)).toBe(JSON.stringify(state.notebook));
  });
});
