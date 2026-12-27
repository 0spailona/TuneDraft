// Юнит-тесты модели тетради (этап 2, №34): сводка валидации из
// docs/specs/domains/tabulature/notebook-model.md — «intended contract
// of stage-2 model unit tests». Конвенции: ошибки — значения (не throw),
// id стабильны и уникальны (№19), мутации иммутабельны.

import type {
  Column,
  ModelErrorCode,
  ModelResult,
  Notebook,
  RawRibbonLine,
  RibbonLine,
  TabLine,
  TextBand,
  TextLine,
} from '../types';
import { DEFAULT_DURATION, FORMAT_VERSION, MAX_COLUMN_TEXTS, MIN_TEXT_LINE_LENGTH } from '../types';
import { type IdGenerator, createIdGenerator } from '../ids';
import type { ColumnsFragment } from '../model';
import {
  addColumnText,
  captureColumnsFragment,
  clearBarline,
  clearColumn,
  createNotebook,
  createTabLine,
  createTextBand,
  createTextLine,
  deleteColumn,
  deleteLine,
  deleteLines,
  editColumnText,
  editNoteFret,
  editTextLine,
  insertColumn,
  insertLine,
  insertNote,
  mergeTextLines,
  moveLine,
  normalizeNotebook,
  removeColumnText,
  removeNote,
  replaceColumns,
  resizeTextLine,
  resolveTextLineResizeShare,
  setBarline,
  splitTabLineAtSystem,
  splitTextLine,
  textLineNeighborLength,
  validateNotebook,
} from '../model';
import { layoutTabLine } from '../../layout-engine';
import {
  bandedNotebookFixture,
  demoNotebookFixture,
  emptyNotebookFixture,
  legacyTextLinesNotebookJson,
} from '../fixtures';

// ─── Помощники ──────────────────────────────────────────────────────────────

/** Распаковка ok-результата в цепочках мутаций (отказ = падение теста). */
function must<T>(result: ModelResult<T>): T {
  if (!result.ok) {
    throw new Error(`ожидали ok: ${JSON.stringify(result.error)}`);
  }
  return result.value;
}

function expectOk<T>(result: {
  ok: boolean;
  error?: unknown;
}): asserts result is { ok: true; value: T } {
  if (!result.ok) {
    throw new Error(`ожидали ok, получили отказ: ${JSON.stringify(result.error)}`);
  }
}

function expectErr(result: ModelResult<unknown>, code: ModelErrorCode): void {
  expect(result.ok).toBe(false);
  if (!result.ok) {
    expect(result.error.code).toBe(code);
  }
}

/** Тетрадь с одной таб-строкой на 4 колонки — база большинства кейсов. */
function baseNotebook(): { nb: Notebook; line: TabLine } {
  const gen = createIdGenerator();
  let nb = createNotebook('Тестовая', gen);
  const line = createTabLine(4, gen);
  nb = must(insertLine(nb, line, 0, gen));
  return { nb, line };
}

const columnId = (line: TabLine, i: number): string => line.columns[i].id;

// ─── Фикстуры валидны по построению ────────────────────────────────────────

describe('фикстуры (этап 2: тест-данные валидны)', () => {
  it('пустая тетрадь валидна', () => {
    const res = validateNotebook(emptyNotebookFixture());
    expectOk(res);
    expect(res.value).toBe(true);
  });

  it('демо-тетрадь валидна: все виды строк и сущностей', () => {
    const nb = demoNotebookFixture();
    expectOk(validateNotebook(nb));
    // Лента: полоса | таб | полоса | таб | полоса — текст-строки живут в
    // полосах до, между и после таб-строк (№6, Т2а A1: insertLine нормализует
    // голые TextLine в полосы из одной строки).
    const kinds = nb.lines.map((l) => l.kind);
    expect(kinds).toEqual(['text-band', 'tab', 'text-band', 'tab', 'text-band']);
  });

  it('демо-тетрадь содержит аккорд, черты и тексты колонок', () => {
    const nb = demoNotebookFixture();
    const tabLines = nb.lines.filter((l): l is TabLine => l.kind === 'tab');
    const barlines = tabLines.flatMap((l) => l.columns.filter((c) => c.kind === 'barline'));
    expect(barlines.length).toBeGreaterThanOrEqual(2);
    const chord = tabLines[0].columns.find((c) => c.notes.length >= 2) as Column;
    expect(chord.notes.length).toBe(2);
    const texts = tabLines[0].texts.filter((t) => t.columnId === chord.id);
    expect(texts.length).toBe(2);
    expect(texts.length).toBeLessThanOrEqual(MAX_COLUMN_TEXTS);
  });
});

// ─── Корневые поля ──────────────────────────────────────────────────────────

describe('корневые поля тетради (№22, №29, №30)', () => {
  it('createNotebook ставит version, id, name, albumId=null и пустую ленту', () => {
    const nb = createNotebook('Моя тетрадь', createIdGenerator());
    expect(nb.version).toBe(FORMAT_VERSION);
    expect(nb.id).toMatch(/^nb-/);
    expect(nb.name).toBe('Моя тетрадь');
    expect(nb.albumId).toBeNull();
    expect(nb.lines).toEqual([]);
  });

  it('createTabLine: колонки пустые, контентные, строй E1 A1 D2 G2', () => {
    const line = createTabLine(3, createIdGenerator());
    expect(line.kind).toBe('tab');
    expect(line.tuning).toEqual([28, 33, 38, 43]);
    expect(line.columns).toHaveLength(3);
    for (const c of line.columns) {
      expect(c.kind).toBe('content');
      expect(c.notes).toEqual([]);
    }
  });
});

// ─── Вставка строк ленты (№36, этап 5) ─────────────────────────────────────

describe('insertLine: вставка строк ленты (№36)', () => {
  it('вставляет таб-строку в середину ленты: порядок остальных сохранён', () => {
    const gen = createIdGenerator();
    // Текст-строки хранятся полосами (Т2а A1) — создаём сразу полосы,
    // чтобы сравнение шло по хранимым id ленты.
    const a = createTextBand([createTextLine('до', gen)], gen);
    const b = createTextBand([createTextLine('после', gen)], gen);
    let nb = createNotebook('Лента', gen);
    nb = must(insertLine(nb, a, 0, gen));
    nb = must(insertLine(nb, b, 1, gen));
    const mid = createTabLine(4, gen);
    const res = insertLine(nb, mid, 1, gen);
    expectOk(res);
    expect(res.value.lines.map((l) => l.id)).toEqual([a.id, mid.id, b.id]);
    expectOk(validateNotebook(res.value));
  });

  it('вставляет текст-строку в конец ленты (позиция lines.length)', () => {
    const gen = createIdGenerator();
    const a = createTextBand([createTextLine('первая', gen)], gen);
    let nb = createNotebook('Лента', gen);
    nb = must(insertLine(nb, a, 0, gen));
    const last = createTextBand([createTextLine('последняя', gen)], gen);
    const res = insertLine(nb, last, nb.lines.length, gen);
    expectOk(res);
    expect(res.value.lines.map((l) => l.id)).toEqual([a.id, last.id]);
    expectOk(validateNotebook(res.value));
  });

  it('вставляет текст-строку перед первой таб-строкой (позиция 0)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const first = createTextBand([createTextLine('в начало', gen)], gen);
    const res = insertLine(nb, first, 0, gen);
    expectOk(res);
    expect(res.value.lines.map((l) => l.id)).toEqual([first.id, line.id]);
  });

  it('иммутабельность: исходная тетрадь не меняется, голая TextLine нормализуется в полосу', () => {
    const { nb, line } = baseNotebook();
    const before = JSON.stringify(nb);
    const gen = createIdGenerator();
    const added = createTextLine('новая', gen);
    const res = insertLine(nb, added, 1, gen);
    expectOk(res);
    expect(JSON.stringify(nb)).toBe(before);
    // Голая TextLine хранится полосой из одной строки (Т2а A1): id полосы
    // свежий (tb-), сама текст-строка — та же ссылка, без копии.
    const stored = res.value.lines[1];
    expect(stored).toBeDefined();
    expect(stored.kind).toBe('text-band');
    expect(stored.id).toMatch(/^tb-/);
    if (stored.kind === 'text-band') {
      expect(stored.lines).toHaveLength(1);
      expect(stored.lines[0]).toBe(added);
    }
    // Соседние строки — те же ссылки: копируется только массив ленты.
    expect(res.value.lines[0]).toBe(line);
  });

  it('позиция вне диапазона — отказ position-out-of-range (№36)', () => {
    const { nb } = baseNotebook();
    const gen = createIdGenerator();
    for (const bad of [-1, 2, 100, 0.5, NaN]) {
      expectErr(insertLine(nb, createTextLine('x', gen), bad, gen), 'position-out-of-range');
    }
  });

  it('строка не объект или неизвестного вида — отказ invalid-notebook (№6)', () => {
    const { nb } = baseNotebook();
    const gen = createIdGenerator();
    // Моделируем битый ввод: не объект, не строка ленты, чужой kind (№6).
    const aliens: readonly unknown[] = [
      null,
      'текст-строка',
      { id: 'x', kind: 'chord' }, // не tab, не text-band и не text (№6)
      { id: 'y' }, // kind отсутствует
    ];
    for (const alien of aliens) {
      expectErr(insertLine(nb, alien as RawRibbonLine, 0, gen), 'invalid-notebook');
    }
  });
});

// ─── Ноты (№3, №19, №20, №21) ───────────────────────────────────────────────

describe('вставка и правка нот', () => {
  it('вставляет ноту: свежий id, duration по умолчанию quarter (№4)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const res = insertNote(
      nb,
      { lineId: line.id, columnId: columnId(line, 0), stringIndex: 0 },
      7,
      gen,
    );
    expectOk(res);
    const note = res.value.lines[0] as TabLine;
    expect(note.columns[0].notes).toHaveLength(1);
    const n = (note.columns[0] as Column).notes[0];
    expect(n).toMatchObject({ stringIndex: 0, fret: 7, duration: DEFAULT_DURATION });
    expect(n.id).toMatch(/^n-/);
  });

  it('иммутабельность: исходная тетрадь не меняется', () => {
    const { nb, line } = baseNotebook();
    const before = JSON.stringify(nb);
    insertNote(
      nb,
      { lineId: line.id, columnId: columnId(line, 1), stringIndex: 1 },
      5,
      createIdGenerator(),
    );
    expect(JSON.stringify(nb)).toBe(before);
  });

  it('граничные лады 0 и 24 допустимы (№3)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const a = insertNote(
      nb,
      { lineId: line.id, columnId: columnId(line, 0), stringIndex: 0 },
      0,
      gen,
    );
    const b = insertNote(
      nb,
      { lineId: line.id, columnId: columnId(line, 1), stringIndex: 0 },
      24,
      gen,
    );
    expectOk(a);
    expectOk(b);
  });

  it('лад вне 0–24 и нецелый — отказ fret-out-of-range (№3)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    for (const bad of [-1, 25, 3.5, NaN]) {
      const res = insertNote(
        nb,
        { lineId: line.id, columnId: columnId(line, 0), stringIndex: 0 },
        bad,
        gen,
      );
      expectErr(res, 'fret-out-of-range');
    }
  });

  it('одна нота на струну в колонке: вторая — отказ cell-not-empty (№20)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const target = { lineId: line.id, columnId: columnId(line, 0), stringIndex: 2 };
    const withNote = must(insertNote(nb, target, 3, gen));
    expectErr(insertNote(withNote, target, 5, gen), 'cell-not-empty');
  });

  it('аккорд: ноты на разных струнах одной колонки — ок (№20)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const col = columnId(line, 0);
    expectOk(insertNote(nb, { lineId: line.id, columnId: col, stringIndex: 0 }, 0, gen));
    expectOk(insertNote(nb, { lineId: line.id, columnId: col, stringIndex: 1 }, 0, gen));
    expectOk(insertNote(nb, { lineId: line.id, columnId: col, stringIndex: 3 }, 2, gen));
  });

  it('струна вне строя — отказ string-index-out-of-range', () => {
    const { nb, line } = baseNotebook();
    for (const bad of [-1, 4, 100]) {
      const res = insertNote(
        nb,
        { lineId: line.id, columnId: columnId(line, 0), stringIndex: bad },
        1,
        createIdGenerator(),
      );
      expectErr(res, 'string-index-out-of-range');
    }
  });

  it('дробная струна — отказ string-index-out-of-range (как вне строя)', () => {
    const { nb, line } = baseNotebook();
    for (const bad of [0.5, 2.5]) {
      const res = insertNote(
        nb,
        { lineId: line.id, columnId: columnId(line, 0), stringIndex: bad },
        1,
        createIdGenerator(),
      );
      expectErr(res, 'string-index-out-of-range');
    }
  });

  it('вставка в колонку-черту — отказ column-is-barline (№18)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const withBar = setBarline(nb, line.id, columnId(line, 2));
    expectOk(withBar);
    const res = insertNote(
      withBar.value,
      { lineId: line.id, columnId: columnId(line, 2), stringIndex: 0 },
      1,
      gen,
    );
    expectErr(res, 'column-is-barline');
  });

  it('editNoteFret меняет лад, id сохраняется (№21)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const target = { lineId: line.id, columnId: columnId(line, 0), stringIndex: 1 };
    const inserted = insertNote(nb, target, 3, gen);
    expectOk(inserted);
    const idBefore = ((inserted.value.lines[0] as TabLine).columns[0] as Column).notes[0].id;
    const edited = editNoteFret(inserted.value, target, 12);
    expectOk(edited);
    const note = ((edited.value.lines[0] as TabLine).columns[0] as Column).notes[0];
    expect(note.fret).toBe(12);
    expect(note.id).toBe(idBefore);
  });

  it('removeNote очищает ячейку, колонка остаётся (№20, №21)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const target = { lineId: line.id, columnId: columnId(line, 0), stringIndex: 0 };
    const withNote = insertNote(nb, target, 9, gen);
    expectOk(withNote);
    const removed = removeNote(withNote.value, target);
    expectOk(removed);
    const col = (removed.value.lines[0] as TabLine).columns[0] as Column;
    expect(col.notes).toHaveLength(0);
    expect(removed.value.lines[0].id).toBe(line.id);
    expect((removed.value.lines[0] as TabLine).columns).toHaveLength(4);
    // Ячейка снова доступна для вставки (пауза — самостоятельная сущность).
    expectOk(insertNote(removed.value, target, 2, gen));
  });

  it('правка/удаление в пустой ячейке — отказ note-not-found', () => {
    const { nb, line } = baseNotebook();
    const target = { lineId: line.id, columnId: columnId(line, 0), stringIndex: 0 };
    expectErr(editNoteFret(nb, target, 5), 'note-not-found');
    expectErr(removeNote(nb, target), 'note-not-found');
  });
});

// ─── Тактовые черты (№18, №35) ──────────────────────────────────────────────

describe('тактовые черты', () => {
  it('setBarline на пустую колонку — ок; повторно — отказ (№18)', () => {
    const { nb, line } = baseNotebook();
    const res = setBarline(nb, line.id, columnId(line, 1));
    expectOk(res);
    const col = (res.value.lines[0] as TabLine).columns[1];
    expect(col.kind).toBe('barline');
    expectErr(setBarline(res.value, line.id, columnId(line, 1)), 'barline-already-set');
  });

  it('setBarline на колонку с нотами — отказ (№18)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const withNote = insertNote(
      nb,
      { lineId: line.id, columnId: columnId(line, 1), stringIndex: 0 },
      1,
      gen,
    );
    expectOk(withNote);
    expectErr(setBarline(withNote.value, line.id, columnId(line, 1)), 'barline-column-not-empty');
  });

  it('setBarline на колонку с текстами — отказ (№18: в черте текстов нет)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const withText = addColumnText(nb, line.id, columnId(line, 1), 'комментарий', gen);
    expectOk(withText);
    expectErr(setBarline(withText.value, line.id, columnId(line, 1)), 'barline-column-not-empty');
  });

  it('clearBarline возвращает пустую контентную колонку, id сохраняется (№35)', () => {
    const { nb, line } = baseNotebook();
    const bar = setBarline(nb, line.id, columnId(line, 2));
    expectOk(bar);
    const idBefore = (bar.value.lines[0] as TabLine).columns[2].id;
    const cleared = clearBarline(bar.value, line.id, columnId(line, 2));
    expectOk(cleared);
    const col = (cleared.value.lines[0] as TabLine).columns[2];
    expect(col.kind).toBe('content');
    expect(col.id).toBe(idBefore);
    expect(col.notes).toEqual([]);
  });

  it('clearBarline на контентной колонке — отказ barline-not-set', () => {
    const { nb, line } = baseNotebook();
    expectErr(clearBarline(nb, line.id, columnId(line, 0)), 'barline-not-set');
  });
});

// ─── Колонки (№35) и каскад (№19) ───────────────────────────────────────────

describe('операции с колонками', () => {
  it('insertColumn слева/справа от средней колонки: новая колонка точно между соседями', () => {
    const { nb, line } = baseNotebook();

    // Слева от col1: новая колонка на позиции 1, между col0 и col1.
    const left = insertColumn(nb, line.id, columnId(line, 1), 'left', createIdGenerator());
    expectOk(left);
    const colsL = (left.value.lines[0] as TabLine).columns;
    expect(colsL).toHaveLength(5);
    expect(colsL[1].kind).toBe('content');
    expect(colsL[1].notes).toEqual([]);
    expect(colsL[0].id).toBe(columnId(line, 0)); // левый сосед не сдвинулся
    expect(colsL[2].id).toBe(columnId(line, 1)); // цель ушла вправо
    expect(colsL[1].id).not.toBe(columnId(line, 0));
    expect(colsL[1].id).not.toBe(columnId(line, 1));
    // Исходные колонки сохранены и в исходном порядке.
    expect(colsL.map((c) => c.id).filter((id) => id !== colsL[1].id)).toEqual(
      line.columns.map((c) => c.id),
    );

    // Справа от col1 (независимый сценарий от той же базы): новая на позиции 2.
    // Свежий генератор на каждый вызов: id новой колонки уникален среди
    // выданных ранее (база заняла c-2..c-5) и не зависит от порядка
    // сценариев left/right (№19).
    const right = insertColumn(nb, line.id, columnId(line, 1), 'right', createIdGenerator());
    expectOk(right);
    const colsR = (right.value.lines[0] as TabLine).columns;
    expect(colsR).toHaveLength(5);
    expect(colsR[2].kind).toBe('content');
    expect(colsR[2].notes).toEqual([]);
    expect(colsR[1].id).toBe(columnId(line, 1)); // цель осталась на месте
    expect(colsR[3].id).toBe(columnId(line, 2)); // правый сосед сместился
    expect(colsR[2].id).not.toBe(columnId(line, 1));
    expect(colsR[2].id).not.toBe(columnId(line, 2));
    expect(colsR.map((c) => c.id).filter((id) => id !== colsR[2].id)).toEqual(
      line.columns.map((c) => c.id),
    );
  });

  it('insertColumn слева от первой колонки: новая в начале ленты колонок', () => {
    const { nb, line } = baseNotebook();
    const leftmost = insertColumn(nb, line.id, columnId(line, 0), 'left', createIdGenerator());
    expectOk(leftmost);
    const cols = (leftmost.value.lines[0] as TabLine).columns;
    expect(cols).toHaveLength(5);
    expect(cols[0].id).not.toBe(columnId(line, 0));
    expect(cols[1].id).toBe(columnId(line, 0));
    expect(cols[4].id).toBe(columnId(line, 3));
  });

  it('insertColumn справа от последней колонки: новая в конце', () => {
    const { nb, line } = baseNotebook();
    const rightmost = insertColumn(nb, line.id, columnId(line, 3), 'right', createIdGenerator());
    expectOk(rightmost);
    const cols = (rightmost.value.lines[0] as TabLine).columns;
    expect(cols).toHaveLength(5);
    expect(cols[4].id).not.toBe(columnId(line, 3));
    expect(cols[3].id).toBe(columnId(line, 3));
    expect(cols[0].id).toBe(columnId(line, 0));
  });

  it('clearColumn удаляет ноты и тексты, колонка остаётся (№35)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const col = columnId(line, 0);
    let cur = nb;
    cur = must(insertNote(cur, { lineId: line.id, columnId: col, stringIndex: 0 }, 3, gen));
    cur = must(addColumnText(cur, line.id, col, 'текст', gen));
    const cleared = clearColumn(cur, line.id, col);
    expectOk(cleared);
    const tab = cleared.value.lines[0] as TabLine;
    expect(tab.columns.some((c) => c.id === col)).toBe(true);
    expect(tab.columns.find((c) => c.id === col)?.notes).toHaveLength(0);
    expect(tab.texts.filter((t) => t.columnId === col)).toHaveLength(0);
  });

  it('clearColumn для черты = снять черту (№35, №18)', () => {
    const { nb, line } = baseNotebook();
    const bar = setBarline(nb, line.id, columnId(line, 0));
    expectOk(bar);
    const cleared = clearColumn(bar.value, line.id, columnId(line, 0));
    expectOk(cleared);
    expect((cleared.value.lines[0] as TabLine).columns[0].kind).toBe('content');
  });

  it('deleteColumn: каскадно удаляет ноты и тексты, соседние не задеты (№19)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const victim = columnId(line, 1);
    const neighbour = columnId(line, 2);
    let cur = nb;
    cur = must(insertNote(cur, { lineId: line.id, columnId: victim, stringIndex: 0 }, 5, gen));
    cur = must(addColumnText(cur, line.id, victim, 'уходит', gen));
    cur = must(addColumnText(cur, line.id, neighbour, 'остаётся', gen));
    const deleted = deleteColumn(cur, line.id, victim);
    expectOk(deleted);
    const tab = deleted.value.lines[0] as TabLine;
    expect(tab.columns.some((c) => c.id === victim)).toBe(false);
    expect(tab.texts.filter((t) => t.columnId === victim)).toHaveLength(0);
    expect(tab.texts.filter((t) => t.columnId === neighbour)).toHaveLength(1);
    expect(tab.columns).toHaveLength(3);
    expectOk(validateNotebook(deleted.value));
  });

  it('deleteColumn колонки-черты работает как обычно', () => {
    const { nb, line } = baseNotebook();
    const bar = setBarline(nb, line.id, columnId(line, 3));
    expectOk(bar);
    const deleted = deleteColumn(bar.value, line.id, columnId(line, 3));
    expectOk(deleted);
    expect((deleted.value.lines[0] as TabLine).columns).toHaveLength(3);
  });

  it('несуществующие line/column — отказы line-not-found / column-not-found', () => {
    const { nb, line } = baseNotebook();
    expectErr(setBarline(nb, 'нет-строки', columnId(line, 0)), 'line-not-found');
    expectErr(setBarline(nb, line.id, 'нет-колонки'), 'column-not-found');
  });
});

// ─── Тексты колонки (№6, №19, №35) ──────────────────────────────────────────

describe('тексты колонки', () => {
  it('addColumnText привязывает по columnId; максимум 3, 4-й — отказ (№6)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const col = columnId(line, 0);
    let cur = nb;
    for (let i = 1; i <= MAX_COLUMN_TEXTS; i++) {
      const res = addColumnText(cur, line.id, col, `текст ${i}`, gen);
      expectOk(res);
      cur = res.value;
    }
    expect(cur.lines[0].kind === 'tab' ? (cur.lines[0] as TabLine).texts : []).toHaveLength(3);
    const fourth = addColumnText(cur, line.id, col, 'лишний', gen);
    expectErr(fourth, 'column-text-limit');
  });

  it('текст колонки длиннее MAX_COLUMN_TEXT_CHARS — отказ column-text-too-long (№24)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    // Ровно порог — ок; порог+1 — отказ. Модель не обрезает и не переносит (№24).
    expectOk(addColumnText(nb, line.id, columnId(line, 0), '123456789012', gen));
    expectErr(
      addColumnText(nb, line.id, columnId(line, 1), '1234567890123', gen),
      'column-text-too-long',
    );
  });

  it('editColumnText на текст длиннее порога — отказ column-text-too-long (№24)', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const col = columnId(line, 0);
    const added = addColumnText(nb, line.id, col, 'короткий', gen);
    expectOk(added);
    const textId = (added.value.lines[0] as TabLine).texts[0].id;
    expectErr(
      editColumnText(added.value, line.id, textId, '1234567890123'),
      'column-text-too-long',
    );
    // Отказ не меняет тетрадь: текст остался прежним.
    expect((added.value.lines[0] as TabLine).texts[0].text).toBe('короткий');
  });

  it('editColumnText меняет текст, id сохраняется; removeColumnText убирает', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const col = columnId(line, 0);
    const added = addColumnText(nb, line.id, col, 'до правки', gen);
    expectOk(added);
    const tab = added.value.lines[0] as TabLine;
    const textId = tab.texts[0].id;
    const edited = editColumnText(added.value, line.id, textId, 'после правки');
    expectOk(edited);
    const editedText = (edited.value.lines[0] as TabLine).texts[0];
    expect(editedText.text).toBe('после правки');
    expect(editedText.id).toBe(textId);
    const removed = removeColumnText(edited.value, line.id, textId);
    expectOk(removed);
    expect((removed.value.lines[0] as TabLine).texts).toHaveLength(0);
  });

  it('текст в колонку-черту не добавляется (№18)', () => {
    const { nb, line } = baseNotebook();
    const bar = setBarline(nb, line.id, columnId(line, 2));
    expectOk(bar);
    expectErr(
      addColumnText(bar.value, line.id, columnId(line, 2), 'текст', createIdGenerator()),
      'column-is-barline',
    );
  });

  it('правка/удаление несуществующего текста — отказ text-not-found', () => {
    const { nb, line } = baseNotebook();
    expectErr(editColumnText(nb, line.id, 't-nope', 'текст'), 'text-not-found');
    expectErr(removeColumnText(nb, line.id, 't-nope'), 'text-not-found');
  });
});

// ─── Валидация агрегата (сводка notebook-model.md) ─────────────────────────

describe('validateNotebook ловит нарушения инвариантов', () => {
  type Mutate = (nb: Notebook) => Notebook;

  /** Валидная база → одно намеренное нарушение → invalid-notebook. */
  function expectInvalid(mutation: Mutate, fragment: string): void {
    const nb = mutation(demoNotebookFixture());
    const res = validateNotebook(nb);
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('invalid-notebook');
      expect(res.error.message).toContain(fragment);
    }
  }

  const firstTab = (nb: Notebook): TabLine =>
    nb.lines.find((l): l is TabLine => l.kind === 'tab') as TabLine;

  it('текст колонки длиннее порога (№24)', () => {
    expectInvalid((nb) => {
      const tab = firstTab(nb);
      return {
        ...nb,
        lines: nb.lines.map((l) =>
          l === tab
            ? {
                ...tab,
                texts: tab.texts.map((t, i) => (i === 0 ? { ...t, text: '1234567890123' } : t)),
              }
            : l,
        ),
      };
    }, 'символов > 12');
  });

  it('лад вне диапазона (№3)', () => {
    expectInvalid(
      (nb) => ({
        ...nb,
        lines: nb.lines.map((l, i) => {
          if (i !== nb.lines.indexOf(firstTab(nb))) return l;
          const tab = l as TabLine;
          return {
            ...tab,
            columns: tab.columns.map((c) =>
              c.notes.length > 0
                ? { ...c, notes: c.notes.map((n, j) => (j === 0 ? { ...n, fret: 99 } : n)) }
                : c,
            ),
          };
        }),
      }),
      'лад вне',
    );
  });

  it('две ноты на одной струне в колонке (№20)', () => {
    expectInvalid((nb) => {
      const tab = firstTab(nb);
      const col = tab.columns.find((c) => c.kind === 'content' && c.notes.length > 0) as Column;
      const doubled: Column = {
        ...col,
        notes: [...col.notes, { ...col.notes[0], id: 'n-dup-string' }],
      };
      return {
        ...nb,
        lines: nb.lines.map((l) =>
          l.kind === 'tab' && l.id === tab.id
            ? { ...tab, columns: tab.columns.map((c) => (c.id === col.id ? doubled : c)) }
            : l,
        ),
      };
    }, 'две ноты');
  });

  it('4-й текст колонки (№6)', () => {
    expectInvalid((nb) => {
      const tab = firstTab(nb);
      const victim = tab.columns.find(
        (c) => tab.texts.filter((t) => t.columnId === c.id).length === 2,
      );
      if (!victim) throw new Error('в демо-фикстуре нет колонки с 2 текстами');
      // У колонки уже 2 текста; добавляем ещё 2 → 4-й нарушает лимит (№6).
      const extra = [
        { id: 't-extra-3', columnId: victim.id, text: 'третий' },
        { id: 't-extra-4', columnId: victim.id, text: 'четвёртый' },
      ];
      return {
        ...nb,
        lines: nb.lines.map((l) =>
          l.kind === 'tab' && l.id === tab.id ? { ...tab, texts: [...tab.texts, ...extra] } : l,
        ),
      };
    }, 'текстов');
  });

  it('columnId указывает на несуществующую колонку (№19)', () => {
    expectInvalid((nb) => {
      const tab = firstTab(nb);
      const orphan = { id: 't-orphan', columnId: 'c-nope', text: 'висящий' };
      return {
        ...nb,
        lines: nb.lines.map((l) =>
          l.kind === 'tab' && l.id === tab.id ? { ...tab, texts: [...tab.texts, orphan] } : l,
        ),
      };
    }, 'не существует');
  });

  it('texts не массив — invalid-notebook, а не throw (этап 7: JSON извне)', () => {
    expectInvalid((nb) => {
      const tab = firstTab(nb);
      // Моделируем битый JSON: line.texts — не массив.
      return {
        ...nb,
        lines: nb.lines.map((l) =>
          l.kind === 'tab' && l.id === tab.id
            ? ({ ...tab, texts: 'abc' } as unknown as TabLine)
            : l,
        ),
      };
    }, 'texts не массив');
  });

  it('notes не массив — invalid-notebook, а не throw (этап 7: JSON извне)', () => {
    expectInvalid((nb) => {
      const tab = firstTab(nb);
      // Моделируем битый JSON: column.notes — не массив.
      return {
        ...nb,
        lines: nb.lines.map((l) =>
          l.kind === 'tab' && l.id === tab.id
            ? {
                ...tab,
                columns: tab.columns.map((c) => ({ ...c, notes: 'abc' }) as unknown as Column),
              }
            : l,
        ),
      };
    }, 'notes не массив');
  });

  it('строй с нечисловым элементом — invalid-notebook (№2)', () => {
    expectInvalid((nb) => {
      const tab = firstTab(nb);
      // Моделируем битый JSON: элементы строя — строки вместо MIDI-нот.
      return {
        ...nb,
        lines: nb.lines.map((l) =>
          l.kind === 'tab' && l.id === tab.id
            ? ({ ...tab, tuning: ['E', 'A', 'D', 'G'] } as unknown as TabLine)
            : l,
        ),
      };
    }, 'элемент не число');
  });

  /** Зеркало expectInvalid для битого JSON извне (этап 7): валидатор обязан
   * вернуть invalid-notebook, а не бросить исключение на null-элементах. */
  function expectInvalidNoThrow(mutation: Mutate, fragment: string): void {
    const nb = mutation(demoNotebookFixture());
    let res: ReturnType<typeof validateNotebook> | undefined;
    expect(() => {
      res = validateNotebook(nb);
    }).not.toThrow();
    expect(res).toBeDefined();
    if (!res) return;
    expect(res.ok).toBe(false);
    if (!res.ok) {
      expect(res.error.code).toBe('invalid-notebook');
      expect(res.error.message).toContain(fragment);
    }
  }

  it('null в lines — invalid-notebook, а не throw (этап 7: JSON извне)', () => {
    expectInvalidNoThrow((nb) => {
      // Моделируем битый JSON: элемент lines — null.
      return { ...nb, lines: [...nb.lines, null] } as unknown as Notebook;
    }, 'строка не объект');
  });

  it('null в columns — invalid-notebook, а не throw (этап 7: JSON извне)', () => {
    expectInvalidNoThrow((nb) => {
      const tab = firstTab(nb);
      // Моделируем битый JSON: элемент columns — null.
      return {
        ...nb,
        lines: nb.lines.map((l) =>
          l.kind === 'tab' && l.id === tab.id
            ? ({ ...tab, columns: [...tab.columns, null] } as unknown as TabLine)
            : l,
        ),
      };
    }, 'колонка не объект');
  });

  it('null в notes — invalid-notebook, а не throw (этап 7: JSON извне)', () => {
    expectInvalidNoThrow((nb) => {
      const tab = firstTab(nb);
      // Моделируем битый JSON: элемент notes — null (в каждой колонке таб-строки).
      return {
        ...nb,
        lines: nb.lines.map((l) => {
          if (l.kind !== 'tab' || l.id !== tab.id) return l;
          return {
            ...tab,
            columns: tab.columns.map(
              (c) => ({ ...c, notes: [...c.notes, null] }) as unknown as Column,
            ),
          };
        }),
      } as unknown as Notebook;
    }, 'нота не объект');
  });

  it('null в texts — invalid-notebook, а не throw (этап 7: JSON извне)', () => {
    expectInvalidNoThrow((nb) => {
      const tab = firstTab(nb);
      // Моделируем битый JSON: элемент texts — null.
      return {
        ...nb,
        lines: nb.lines.map((l) =>
          l.kind === 'tab' && l.id === tab.id
            ? ({ ...tab, texts: [...tab.texts, null] } as unknown as TabLine)
            : l,
        ),
      };
    }, 'текст колонки не объект');
  });

  it('нота без duration (№4)', () => {
    expectInvalid((nb) => {
      const tab = firstTab(nb);
      return {
        ...nb,
        lines: nb.lines.map((l) => {
          if (l.kind !== 'tab' || l.id !== tab.id) return l;
          return {
            ...tab,
            columns: tab.columns.map((c) =>
              c.notes.length > 0
                ? {
                    ...c,
                    notes: c.notes.map((n, j) => (j === 0 ? { ...n, duration: '' } : n)),
                  }
                : c,
            ),
          };
        }),
      };
    }, 'duration');
  });

  it('дублирующийся id (№19)', () => {
    expectInvalid((nb) => {
      const tab = firstTab(nb);
      return {
        ...nb,
        lines: nb.lines.map((l) =>
          l.kind === 'tab' && l.id === tab.id
            ? { ...tab, columns: [...tab.columns, { ...tab.columns[0] }] } // тот же id
            : l,
        ),
      };
    }, 'дублируется');
  });

  it('черта с нотами (№18)', () => {
    expectInvalid((nb) => {
      const tab = firstTab(nb);
      const barCol = tab.columns.find((c) => c.kind === 'barline');
      if (!barCol) throw new Error('в демо-фикстуре нет черты');
      const spoiled: Column = {
        ...barCol,
        notes: [{ id: 'n-in-bar', stringIndex: 0, fret: 1, duration: 'quarter' }],
      };
      return {
        ...nb,
        lines: nb.lines.map((l) =>
          l.kind === 'tab' && l.id === tab.id
            ? { ...tab, columns: tab.columns.map((c) => (c.id === barCol.id ? spoiled : c)) }
            : l,
        ),
      };
    }, 'содержит ноты');
  });
});

// ─── Конвенция ошибок-значений (data-flow.md, EXECUTE) ──────────────────────

describe('ошибки — значения, не исключения', () => {
  it('все операции возвращают {ok:false,error} вместо throw', () => {
    const { nb, line } = baseNotebook();
    const attempts: Array<{ run: () => unknown }> = [
      {
        run: () =>
          insertNote(
            nb,
            { lineId: line.id, columnId: columnId(line, 0), stringIndex: 0 },
            99,
            createIdGenerator(),
          ),
      },
      { run: () => setBarline(nb, 'nope', 'nope') },
      { run: () => deleteColumn(nb, line.id, 'nope') },
      { run: () => addColumnText(nb, 'nope', 'nope', 'x', createIdGenerator()) },
      {
        run: () =>
          editNoteFret(nb, { lineId: line.id, columnId: columnId(line, 0), stringIndex: 0 }, 1),
      },
      {
        run: () => removeNote(nb, { lineId: line.id, columnId: columnId(line, 0), stringIndex: 0 }),
      },
    ];
    for (const a of attempts) {
      expect(() => a.run()).not.toThrow();
      const res = a.run() as { ok: boolean };
      expect(res.ok).toBe(false);
    }
  });

  it('отказ ничего не мутирует: тетрадь до == тетрадь после', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const withNote = insertNote(
      nb,
      { lineId: line.id, columnId: columnId(line, 0), stringIndex: 0 },
      1,
      gen,
    );
    expectOk(withNote);
    const before = JSON.stringify(withNote.value);
    const refused = insertNote(
      withNote.value,
      { lineId: line.id, columnId: columnId(line, 0), stringIndex: 0 },
      2,
      gen,
    );
    expect(refused.ok).toBe(false);
    expect(JSON.stringify(withNote.value)).toBe(before);
  });
});

// ─── Уникальность и стабильность id (№19) ──────────────────────────────────

describe('id: уникальность и стабильность (№19)', () => {
  it('все id демо-тетради уникальны', () => {
    const nb = demoNotebookFixture();
    const ids = [nb.id];
    for (const line of nb.lines) {
      ids.push(line.id);
      if (line.kind === 'tab') {
        for (const c of line.columns) {
          ids.push(c.id);
          for (const n of c.notes) ids.push(n.id);
        }
        for (const t of line.texts) ids.push(t.id);
      } else if (line.kind === 'text-band') {
        // Члены полосы — тоже сущности с id (№19, Т2а).
        for (const m of line.lines) ids.push(m.id);
      }
    }
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('генератор детерминирован: две идентичные сборки дают одинаковые id', () => {
    const a = demoNotebookFixture();
    const b = demoNotebookFixture();
    expect(JSON.stringify(a)).toBe(JSON.stringify(b));
  });

  it('фикстура и правка на одном генераторе: вставки продолжают нумерацию (R6)', () => {
    // Апп-сценарий (wiring App): фикстура и мутации правки живут на одном
    // генераторе. Раньше экран имел свой счётчик с нуля, и вторая текст-строка
    // правки получала tx-2 — id заголовка фикстуры — отказ line-id-duplicate.
    const gen = createIdGenerator();
    let nb = demoNotebookFixture(gen);
    nb = must(insertLine(nb, createTextLine('Новая строка 1', gen), nb.lines.length, gen));
    nb = must(insertLine(nb, createTextLine('Новая строка 2', gen), nb.lines.length, gen));
    expect(validateNotebook(nb).ok).toBe(true);
    // Нумерация продолжилась после фикстуры: фикстура потребила 35 вызовов
    // (32 прежних + 3 id полос на обёртку своих текст-строк, Т2а A1), затем
    // tx-36, tb-37, tx-38, tb-39 — последняя строка ленты хранится полосой.
    const last = nb.lines[nb.lines.length - 1];
    expect(last?.id).toBe('tb-39');
    if (last?.kind === 'text-band') {
      expect(last.lines[0]?.text).toBe('Новая строка 2');
    }
  });
});

// ─── Повторная вставка той же ссылки (21.2а ревью ST-5) ────────────────────

describe('insertLine: повторная вставка той же ссылки (21.2а ревью ST-5)', () => {
  it('дубль id — отказ line-id-duplicate', () => {
    const { nb, line } = baseNotebook();
    const gen = createIdGenerator();
    const result = insertLine(nb, line, nb.lines.length, gen);
    expectErr(result, 'line-id-duplicate');
  });

  it('та же ссылка на другую позицию тоже отклоняется — id уже в ленте', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Дубль', gen);
    const a = createTextLine('га', gen);
    nb = must(insertLine(nb, a, 0, gen));
    const b = createTextLine('ра', gen);
    nb = must(insertLine(nb, b, 1, gen));
    expectErr(insertLine(nb, a, 0, gen), 'line-id-duplicate');
  });

  it('легитимная повторная вставка новой строки после отката — ok', () => {
    const gen = createIdGenerator();
    const rollback = createNotebook('Дубль', gen);
    const fresh = createTextLine('ра', gen);
    const restored = must(insertLine(rollback, fresh, 0, gen));
    expect(restored.lines).toHaveLength(1);
    // Хранение полосой (Т2а A1): полоса — новая сущность со своим id,
    // сама вставленная текст-строка — та же ссылка с тем же id.
    const stored = restored.lines[0];
    expect(stored.kind).toBe('text-band');
    if (stored.kind === 'text-band') {
      expect(stored.lines[0]).toBe(fresh);
      expect(stored.lines[0]?.id).toBe(fresh.id);
    }
  });
});

// ─── Удаление строк ленты (№36) ────────────────────────────────────────────

describe('deleteLine: удаление строк ленты (№36)', () => {
  /** Лента [текст, таб, текст]: таб-строка с нотой и текстом колонки (№19). */
  function ribbon(): { nb: Notebook; before: RibbonLine; tab: TabLine; after: RibbonLine } {
    const gen = createIdGenerator();
    let nb = createNotebook('Лента', gen);
    nb = must(insertLine(nb, createTextLine('до', gen), 0, gen));
    nb = must(insertLine(nb, createTabLine(4, gen), 1, gen));
    nb = must(insertLine(nb, createTextLine('после', gen), 2, gen));
    const tab = nb.lines[1] as TabLine;
    nb = must(
      insertNote(nb, { lineId: tab.id, columnId: columnId(tab, 0), stringIndex: 0 }, 3, gen),
    );
    nb = must(addColumnText(nb, tab.id, columnId(tab, 1), 'уходит', gen));
    return { nb, before: nb.lines[0], tab: nb.lines[1] as TabLine, after: nb.lines[2] };
  }

  it('удаляет текст-строку: остальные строки не задеты, те же ссылки (№6)', () => {
    const { nb, before, tab, after } = ribbon();
    const beforeJson = JSON.stringify(nb);
    const res = deleteLine(nb, before.id);
    expectOk(res);
    expect(res.value.lines.map((l) => l.id)).toEqual([tab.id, after.id]);
    // Соседние строки — те же ссылки: копируется только массив ленты.
    expect(res.value.lines[0]).toBe(tab);
    expect(res.value.lines[1]).toBe(after);
    // Иммутабельность: исходная тетрадь не меняется (JSON-пин).
    expect(JSON.stringify(nb)).toBe(beforeJson);
    expectOk(validateNotebook(res.value));
  });

  it('удаляет таб-строку целиком: колонки, ноты и тексты уходят каскадом (№19, №36)', () => {
    const nb = demoNotebookFixture();
    const victim = nb.lines[1] as TabLine; // таб-строка A: ноты, черты, 2 текста
    expect(victim.kind).toBe('tab');
    const noteIds = victim.columns.flatMap((c) => c.notes.map((n) => n.id));
    const textIds = victim.texts.map((t) => t.id);
    expect(noteIds.length).toBeGreaterThan(0);
    expect(textIds.length).toBeGreaterThan(0);
    const before = JSON.stringify(nb);
    const res = deleteLine(nb, victim.id);
    expectOk(res);
    // Строка ушла целиком: ни один id её содержимого не живёт в новой тетради.
    const alive = new Set<string>([res.value.id]);
    for (const l of res.value.lines) {
      alive.add(l.id);
      if (l.kind === 'tab') {
        for (const c of l.columns) {
          alive.add(c.id);
          for (const n of c.notes) alive.add(n.id);
        }
        for (const t of l.texts) alive.add(t.id);
      }
    }
    expect(res.value.lines.some((l) => l.id === victim.id)).toBe(false);
    for (const id of [...noteIds, ...textIds]) {
      expect(alive.has(id)).toBe(false);
    }
    // Полосы текст-строк не задеты (№6) — те же ссылки.
    const textsBefore = nb.lines.filter((l) => l.kind === 'text-band');
    const textsAfter = res.value.lines.filter((l) => l.kind === 'text-band');
    expect(textsAfter).toHaveLength(textsBefore.length);
    textsAfter.forEach((l, i) => expect(l).toBe(textsBefore[i]));
    // Оставшаяся таб-строка B не задета — та же ссылка.
    const tabB = nb.lines.find((l): l is TabLine => l.kind === 'tab' && l.id !== victim.id);
    expect(tabB).toBeDefined();
    expect(res.value.lines.find((l) => l.id === tabB?.id)).toBe(tabB);
    // Иммутабельность: исходная тетрадь не меняется (JSON-пин).
    expect(JSON.stringify(nb)).toBe(before);
    expectOk(validateNotebook(res.value));
  });

  it('удаление последней строки даёт валидную пустую ленту (№6)', () => {
    const { nb, line } = baseNotebook();
    const res = deleteLine(nb, line.id);
    expectOk(res);
    expect(res.value.lines).toEqual([]);
    expectOk(validateNotebook(res.value));
  });

  it('последовательное удаление всех строк завершается валидной пустой лентой', () => {
    let cur = demoNotebookFixture();
    const snapshot = cur.lines;
    for (const l of snapshot) {
      cur = must(deleteLine(cur, l.id));
    }
    expect(cur.lines).toEqual([]);
    expectOk(validateNotebook(cur));
  });

  it('неизвестный id — отказ line-not-found', () => {
    const { nb } = baseNotebook();
    expectErr(deleteLine(nb, 'tl-nope'), 'line-not-found');
    expectErr(deleteLine(nb, 'tx-nope'), 'line-not-found');
  });
});

// ─── Удаление набором строк (Т2а S3) ────────────────────────────────────────

describe('deleteLines: удаление набором строк (Т2а S3)', () => {
  /** Лента [полоса(верх,низ), таб, полоса(одиночка)]: таб с нотой и текстом (№19). */
  function banded(): { nb: Notebook; bandX: TextBand; tab: TabLine; bandY: TextBand } {
    const gen = createIdGenerator();
    let nb = createNotebook('Набор', gen);
    const bandX = createTextBand([createTextLine('верх', gen), createTextLine('низ', gen)], gen);
    nb = must(insertLine(nb, bandX, 0, gen));
    nb = must(insertLine(nb, createTabLine(4, gen), 1, gen));
    nb = must(insertLine(nb, createTextLine('одиночка', gen), 2, gen));
    // Вставки нот/текстов иммутабельно заменяют таб-строку: ссылка на неё —
    // ПОСЛЕ содержательных мутаций (иначе у tab не будет ни ноты, ни текста).
    const tabRef = nb.lines[1];
    if (tabRef === undefined || tabRef.kind !== 'tab') {
      throw new Error('тест сломан: в ленте нет таб-строки');
    }
    nb = must(
      insertNote(nb, { lineId: tabRef.id, columnId: columnId(tabRef, 0), stringIndex: 0 }, 3, gen),
    );
    nb = must(addColumnText(nb, tabRef.id, columnId(tabRef, 1), 'уходит', gen));
    const tab = nb.lines[1];
    if (tab === undefined || tab.kind !== 'tab') {
      throw new Error('тест сломан: в ленте нет таб-строки');
    }
    const bandY = nb.lines[2];
    if (bandY === undefined || bandY.kind !== 'text-band') {
      throw new Error('тест сломан: в ленте нет полосы-одиночки');
    }
    return { nb, bandX, tab, bandY };
  }

  it('удаляет член пары: сосед выживает, id полосы сохранён (№19)', () => {
    const { nb, bandX } = banded();
    const beforeJson = JSON.stringify(nb);
    const top = bandX.lines[0];
    const bottom = bandX.lines[1];
    if (top === undefined || bottom === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const res = deleteLines(nb, [top.id]);
    expectOk(res);
    // Лента по-прежнему из трёх строк: полоса X усохла до одной, не исчезла.
    expect(res.value.lines).toHaveLength(3);
    const survivor = res.value.lines[0];
    if (survivor === undefined || survivor.kind !== 'text-band') {
      throw new Error('тест сломан: ожидали полосу на месте пары');
    }
    // Id полосы сохранён — выжила полоса, а не новая сущность (№19).
    expect(survivor.id).toBe(bandX.id);
    expect(survivor.lines).toEqual([bottom]);
    expect(survivor.lines[0]).toBe(bottom);
    // Соседние строки ленты — те же ссылки: копируется только затронутая полоса.
    expect(res.value.lines[1]).toBe(nb.lines[1]);
    expect(res.value.lines[2]).toBe(nb.lines[2]);
    // Иммутабельность: исходная тетрадь не меняется (JSON-пин).
    expect(JSON.stringify(nb)).toBe(beforeJson);
    expectOk(validateNotebook(res.value));
  });

  it('удаляет полосу по id полосы и по всем членам — тот же итог: полоса уходит', () => {
    const { nb, bandX, tab, bandY } = banded();
    const byBandId = must(deleteLines(nb, [bandY.id]));
    const byMembers = must(
      deleteLines(
        nb,
        bandY.lines.map((m) => m.id),
      ),
    );
    expect(byMembers.lines).toEqual(byBandId.lines);
    // Остались полоса X и таб-система — в прежнем порядке.
    expect(byBandId.lines.map((l) => l.id)).toEqual([bandX.id, tab.id]);
    expectOk(validateNotebook(byBandId));
  });

  it('удаляет таб-систему целиком: колонки, ноты и тексты уходят каскадом (№19)', () => {
    const { nb, tab } = banded();
    const noteIds = tab.columns.flatMap((c) => c.notes.map((n) => n.id));
    const textIds = tab.texts.map((t) => t.id);
    expect(noteIds.length).toBeGreaterThan(0);
    expect(textIds.length).toBeGreaterThan(0);
    const before = JSON.stringify(nb);
    const res = deleteLines(nb, [tab.id]);
    expectOk(res);
    // Ни один id содержимого удалённой системы не живёт в новой тетради.
    const alive = new Set<string>([res.value.id]);
    for (const l of res.value.lines) {
      alive.add(l.id);
      if (l.kind === 'text-band') {
        for (const m of l.lines) alive.add(m.id);
      }
    }
    for (const id of [tab.id, ...tab.columns.map((c) => c.id), ...noteIds, ...textIds]) {
      expect(alive.has(id)).toBe(false);
    }
    // Полосы не задеты — те же ссылки.
    expect(res.value.lines[0]).toBe(nb.lines[0]);
    expect(res.value.lines[1]).toBe(nb.lines[2]);
    // Иммутабельность: исходная тетрадь не меняется (JSON-пин).
    expect(JSON.stringify(nb)).toBe(before);
    expectOk(validateNotebook(res.value));
  });

  it('удаляет набор из разных видов одним вызовом: порядок остальных сохранён', () => {
    const { nb, bandX, tab, bandY } = banded();
    const bottom = bandX.lines[1];
    if (bottom === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const res = deleteLines(nb, [tab.id, bottom.id, bandY.id]);
    expectOk(res);
    // Живёт только верхний член полосы X: полоса X усохла, полоса Y ушла,
    // таб-система ушла — лента из одной строки.
    expect(res.value.lines).toHaveLength(1);
    const only = res.value.lines[0];
    if (only === undefined || only.kind !== 'text-band') {
      throw new Error('тест сломан: ожидали полосу в итоговой ленте');
    }
    expect(only.id).toBe(bandX.id);
    expect(only.lines.map((m) => m.id)).toEqual([bandX.lines[0]?.id]);
    expectOk(validateNotebook(res.value));
  });

  it('id полосы и член той же полосы в одном наборе — полоса уходит один раз', () => {
    const { nb, bandX, tab, bandY } = banded();
    const top = bandX.lines[0];
    if (top === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const res = must(deleteLines(nb, [bandX.id, top.id]));
    expect(res.lines.map((l) => l.id)).toEqual([tab.id, bandY.id]);
    expectOk(validateNotebook(res));
  });

  it('отказ части набора = отказ всего: неизвестный id — line-not-found без мутации', () => {
    const { nb, bandX, tab } = banded();
    const beforeJson = JSON.stringify(nb);
    const top = bandX.lines[0];
    if (top === undefined) {
      throw new Error('тест сломан: полоса без пары');
    }
    const res = deleteLines(nb, [top.id, tab.id, 'ghost-line']);
    expectErr(res, 'line-not-found');
    // Тетрадь не мутирована: ни член не удалён, ни система не ушла (JSON-пин).
    expect(JSON.stringify(nb)).toBe(beforeJson);
  });

  it('пустой список — отказ invalid-notebook без мутации', () => {
    const { nb } = banded();
    const beforeJson = JSON.stringify(nb);
    expectErr(deleteLines(nb, []), 'invalid-notebook');
    expect(JSON.stringify(nb)).toBe(beforeJson);
  });

  it('отказ не жжёт id (№19): gen после отказа продолжает без пропусков', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Дисциплина', gen);
    nb = must(insertLine(nb, createTextLine('а', gen), 0, gen));
    const aliveId = nb.lines[0]?.id;
    if (aliveId === undefined) {
      throw new Error('тест сломан: лента пуста');
    }
    // Отказ удаления: deleteLines gen не принимает — сжечь нечего.
    expectErr(deleteLines(nb, ['ghost-line']), 'line-not-found');
    // Следующий выданный id — непосредственный преемник живого (сквозной счётчик).
    const nextId = gen('tx-');
    expect(Number(nextId.slice(3))).toBe(Number(aliveId.slice(3)) + 1);
  });

  it('удаление набором всех строк даёт валидную пустую ленту (№6)', () => {
    const { nb, bandX, tab, bandY } = banded();
    const res = must(deleteLines(nb, [bandX.id, tab.id, bandY.id]));
    expect(res.lines).toEqual([]);
    expectOk(validateNotebook(res));
  });

  it('повторное удаление уже удалённого в наборе — line-not-found (id не воскресают)', () => {
    const { nb, bandY } = banded();
    const first = must(deleteLines(nb, [bandY.id]));
    expectErr(deleteLines(first, [bandY.id]), 'line-not-found');
  });
});

// ─── Перемещение строк ленты (№36) ─────────────────────────────────────────

describe('moveLine: перестановка строк ленты (№36)', () => {
  /** Лента [a, b, c] из трёх текст-строк. */
  function abc(): { nb: Notebook; a: RibbonLine; b: RibbonLine; c: RibbonLine } {
    const gen = createIdGenerator();
    let nb = createNotebook('Лента', gen);
    nb = must(insertLine(nb, createTextLine('a', gen), 0, gen));
    nb = must(insertLine(nb, createTextLine('b', gen), 1, gen));
    nb = must(insertLine(nb, createTextLine('c', gen), 2, gen));
    return { nb, a: nb.lines[0], b: nb.lines[1], c: nb.lines[2] };
  }

  it('перемещает последнюю строку наверх: порядок остальных сохранён, одна перестановка', () => {
    const { nb, a, b, c } = abc();
    const res = moveLine(nb, c.id, 0);
    expectOk(res);
    expect(res.value.lines.map((l) => l.id)).toEqual([c.id, a.id, b.id]);
    // Ровно одна перестановка: длина и состав ленты не изменились.
    expect(res.value.lines).toHaveLength(3);
    // Перемещённая строка и соседи — те же ссылки.
    expect(res.value.lines[0]).toBe(c);
    expect(res.value.lines[1]).toBe(a);
    expect(res.value.lines[2]).toBe(b);
    expectOk(validateNotebook(res.value));
  });

  it('перемещает первую строку в конец (toPosition = lines.length - 1)', () => {
    const { nb, a, b, c } = abc();
    const res = moveLine(nb, a.id, nb.lines.length - 1);
    expectOk(res);
    expect(res.value.lines.map((l) => l.id)).toEqual([b.id, c.id, a.id]);
  });

  it('перемещает среднюю строку наверх: относительный порядок остальных сохранён', () => {
    const { nb, a, b, c } = abc();
    const res = moveLine(nb, b.id, 0);
    expectOk(res);
    // a и c не меняются местами — семантика remove-then-insert (№36).
    expect(res.value.lines.map((l) => l.id)).toEqual([b.id, a.id, c.id]);
  });

  it('перемещает таб-строку между текст-строками (лента смешанных видов, №6)', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Лента', gen);
    nb = must(insertLine(nb, createTextLine('вверх', gen), 0, gen));
    nb = must(insertLine(nb, createTabLine(2, gen), 1, gen));
    nb = must(insertLine(nb, createTextLine('вниз', gen), 2, gen));
    const tab = nb.lines[1] as TabLine;
    const down = nb.lines[2];
    const res = moveLine(nb, tab.id, 2);
    expectOk(res);
    expect(res.value.lines.map((l) => l.id)).toEqual([nb.lines[0].id, down.id, tab.id]);
    expect(res.value.lines[2]).toBe(tab);
    expectOk(validateNotebook(res.value));
  });

  it('toPosition вне диапазона 0..lines.length - 1 или не целое — отказ position-out-of-range', () => {
    const { nb } = abc();
    // Диапазон после удаления строки: 0..2 для ленты из 3 строк (№36).
    for (const bad of [-1, 3, 100, 0.5, NaN]) {
      expectErr(moveLine(nb, nb.lines[0].id, bad), 'position-out-of-range');
    }
  });

  it('одна строка в ленте: валидна только позиция 0', () => {
    const { nb, line } = baseNotebook();
    expectErr(moveLine(nb, line.id, 1), 'position-out-of-range');
    expectOk(moveLine(nb, line.id, 0));
  });

  it('неизвестный id — отказ line-not-found', () => {
    const { nb } = abc();
    expectErr(moveLine(nb, 'tx-nope', 0), 'line-not-found');
  });

  it('toPosition == текущий индекс — валидный no-op: тетрадь структурно без изменений', () => {
    const { nb, a, b, c } = abc();
    const before = JSON.stringify(nb);
    const res = moveLine(nb, b.id, 1);
    expectOk(res);
    expect(res.value.lines.map((l) => l.id)).toEqual([a.id, b.id, c.id]);
    expect(JSON.stringify(res.value)).toBe(before);
  });

  it('иммутабельность: исходная тетрадь не меняется (JSON-пин)', () => {
    const { nb, a, c } = abc();
    const before = JSON.stringify(nb);
    const res = moveLine(nb, c.id, 0);
    expectOk(res);
    expect(JSON.stringify(nb)).toBe(before);
    // Незадетая строка — та же ссылка.
    expect(res.value.lines.find((l) => l.id === a.id)).toBe(a);
  });
});

// ─── Полосы текст-строк и длина (этап 7, Т2а S4) ───────────────────────────

describe('полосы текст-строк: TextBand и TextLine.length (Т2а S4)', () => {
  it('createTextBand + insertLine: полоса живёт в ленте и валидна', () => {
    const gen = createIdGenerator();
    const band = createTextBand(
      [createTextLine('левая', gen, 0.4), createTextLine('правая', gen, 0.6)],
      gen,
    );
    expect(band.kind).toBe('text-band');
    expect(band.id).toMatch(/^tb-/);
    let nb = createNotebook('Полосы', gen);
    nb = must(insertLine(nb, band, 0, gen));
    expect(nb.lines[0]).toBe(band);
    expectOk(validateNotebook(nb));
  });

  it('вставка голой TextLine — полоса из одной строки; отказ не сжигает id полосы (№19)', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Полосы', gen);
    const line = createTextLine('позже', gen);
    // Отказ по позиции ДО нормализации: gen не вызван, полоса не родилась.
    expectErr(insertLine(nb, line, 5, gen), 'position-out-of-range');
    nb = must(insertLine(nb, line, 0, gen));
    const stored = nb.lines[0];
    expect(stored.kind).toBe('text-band');
    if (stored.kind === 'text-band') {
      // До отказа gen выдал nb-1 и tx-2; отказ потратил ноль вызовов — полоса
      // получила следующий по счёту tb-3 (сгоревший отказ дал бы tb-4).
      expect(stored.id).toBe('tb-3');
      expect(stored.lines[0]).toBe(line);
    }
    expectOk(validateNotebook(nb));
  });

  it('фикстура с полосами валидна: одиночная полоса и пара с длинами', () => {
    const nb = bandedNotebookFixture();
    expectOk(validateNotebook(nb));
    const bands = nb.lines.filter((l): l is TextBand => l.kind === 'text-band');
    expect(bands).toHaveLength(2);
    expect(bands[0].lines).toHaveLength(1);
    expect(bands[0].lines[0].length).toBeUndefined(); // нет поля = вся ширина
    expect(bands[1].lines).toHaveLength(2);
    expect(bands[1].lines.map((m) => m.length)).toEqual([0.4, 0.6]);
  });

  it('длина переживает JSON-круг: stringify → parse → normalize (файл и undo/redo)', () => {
    const nb = bandedNotebookFixture();
    const round: unknown = JSON.parse(JSON.stringify(nb));
    const gen = createIdGenerator();
    const res = normalizeNotebook(round, gen);
    expectOk(res);
    // Поля-доли — обычные сериализуемые данные: JSON тетради не меняется,
    // значит undo/redo (снимки той же структуры) переносят длину без потерь.
    expect(JSON.stringify(res.value)).toBe(JSON.stringify(nb));
  });

  it('createTextLine без length — поля нет вовсе, не ключ с undefined', () => {
    const line = createTextLine('на всю ширину', createIdGenerator());
    expect('length' in line).toBe(false);
    expect(JSON.stringify(line)).not.toContain('length');
  });
});

// ─── Нормализация старых JSON (легаси-чтение, Т2а A1) ──────────────────────

describe('normalizeNotebook: легаси-чтение (Т2а A1)', () => {
  it('голые TextLine становятся полосами из одной строки, id строк сохранены', () => {
    const gen = createIdGenerator();
    const res = normalizeNotebook(legacyTextLinesNotebookJson(), gen);
    expectOk(res);
    const nb = res.value;
    // Порядок ленты сохранён: полоса | таб | полоса (по полосе на голую строку).
    expect(nb.lines.map((l) => l.kind)).toEqual(['text-band', 'tab', 'text-band']);
    const bands = nb.lines.filter((l): l is TextBand => l.kind === 'text-band');
    expect(bands.map((b) => b.id)).toEqual(['tb-1', 'tb-2']);
    expect(bands[0].lines[0]).toEqual({ kind: 'text', id: 'tx-1', text: 'Интро' });
    expect(bands[1].lines[0]).toEqual({ kind: 'text', id: 'tx-2', text: 'Кода' });
    expectOk(validateNotebook(nb));
  });

  it('нормализация идемпотентна: повторный проход даёт тот же результат (№14)', () => {
    const gen1 = createIdGenerator();
    const first = must(normalizeNotebook(legacyTextLinesNotebookJson(), gen1));
    const gen2 = createIdGenerator();
    // Уже нормализованная тетрадь не содержит голых TextLine — gen2 не
    // вызывается ни разу, свежий генератор даёт тот же результат (детерминизм).
    const second = must(normalizeNotebook(first, gen2));
    expect(second).toEqual(first);
    expect(JSON.stringify(second)).toBe(JSON.stringify(first));
  });

  it('нечитаемый каркас — отказ invalid-notebook, не исключение', () => {
    const gen = createIdGenerator();
    expectErr(normalizeNotebook(null, gen), 'invalid-notebook');
    expectErr(normalizeNotebook('тетрадь', gen), 'invalid-notebook');
    // lines не массив.
    expectErr(
      normalizeNotebook({ version: 1, id: 'nb-1', name: 'x', albumId: null }, gen),
      'invalid-notebook',
    );
    // version не число.
    expectErr(
      normalizeNotebook({ version: true, id: 'nb-1', name: 'x', albumId: null, lines: [] }, gen),
      'invalid-notebook',
    );
    // id пуст.
    expectErr(
      normalizeNotebook({ version: 1, id: '', name: 'x', albumId: null, lines: [] }, gen),
      'invalid-notebook',
    );
    // albumId не строка и не null.
    expectErr(
      normalizeNotebook({ version: 1, id: 'nb-1', name: 'x', albumId: 5, lines: [] }, gen),
      'invalid-notebook',
    );
    // Неизвестный вид строки.
    expectErr(
      normalizeNotebook(
        { version: 1, id: 'nb-1', name: 'x', albumId: null, lines: [{ kind: 'chord', id: 'x' }] },
        gen,
      ),
      'invalid-notebook',
    );
  });
});

// ─── validateNotebook: инварианты полос (№6, №19, Т2а) ─────────────────────

describe('validateNotebook: полосы — 1..2 строки, длина 0..1, id', () => {
  /** Тетрадь [таб-строка, посторонняя полоса] — подстановка битых полос. */
  function nbWithBand(band: unknown): Notebook {
    const gen = createIdGenerator();
    let nb = createNotebook('Валидация', gen);
    const tab = createTabLine(2, gen);
    nb = must(insertLine(nb, tab, 0, gen));
    return { ...nb, lines: [nb.lines[0], band as RibbonLine] };
  }

  it('полоса без строк — invalid-notebook', () => {
    expectErr(
      validateNotebook(nbWithBand({ kind: 'text-band', id: 'tb-x', lines: [] })),
      'invalid-notebook',
    );
  });

  it('полоса из трёх строк — invalid-notebook (максимум 2)', () => {
    const gen = createIdGenerator();
    const three = [createTextLine('а', gen), createTextLine('б', gen), createTextLine('в', gen)];
    expectErr(
      validateNotebook(nbWithBand({ kind: 'text-band', id: 'tb-x', lines: three })),
      'invalid-notebook',
    );
  });

  it('длина вне 0..1 — invalid-notebook: дробь > 1, отрицательная, NaN, бесконечность, не число', () => {
    const cases: readonly unknown[] = [1.5, -0.1, NaN, Infinity, 'половина'].map((length, i) => ({
      kind: 'text-band',
      id: 'tb-x',
      lines: [{ kind: 'text', id: `tx-${i}`, text: 'x', length }],
    }));
    for (const band of cases) {
      expectErr(validateNotebook(nbWithBand(band)), 'invalid-notebook');
    }
  });

  it('границы длины 0 и 1 валидны; отсутствие поля — валидно', () => {
    const gen = createIdGenerator();
    const band = createTextBand(
      [createTextLine('ноль', gen, 0), createTextLine('единица', gen, 1)],
      gen,
    );
    let nb = createNotebook('Валидация', gen);
    nb = must(insertLine(nb, band, 0, gen));
    expectOk(validateNotebook(nb));
  });

  it('в полосе не текст-строка — invalid-notebook: полосы с таб-строками не смешиваются', () => {
    const tab = createTabLine(1, createIdGenerator());
    expectErr(
      validateNotebook(nbWithBand({ kind: 'text-band', id: 'tb-x', lines: [tab] })),
      'invalid-notebook',
    );
  });

  it('дубль id члена полосы с верхним уровнем — invalid-notebook (№19)', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Валидация', gen);
    const tab = createTabLine(2, gen);
    nb = must(insertLine(nb, tab, 0, gen));
    const member = createTextLine('дубль', gen);
    const clash: TextLine = { ...member, id: tab.id };
    const band: RibbonLine = { kind: 'text-band', id: 'tb-x', lines: [clash] };
    expectErr(validateNotebook({ ...nb, lines: [nb.lines[0], band] }), 'invalid-notebook');
    // Дубль id самой полосы с существующей строкой ленты.
    const band2: RibbonLine = { kind: 'text-band', id: tab.id, lines: [member] };
    expectErr(validateNotebook({ ...nb, lines: [nb.lines[0], band2] }), 'invalid-notebook');
  });

  it('дубль id двух членов одной полосы — invalid-notebook; insertLine тоже отказывает (№19)', () => {
    const gen = createIdGenerator();
    const m = createTextLine('x', gen);
    const band: RibbonLine = { kind: 'text-band', id: 'tb-1', lines: [m, { ...m }] };
    const nb = createNotebook('Валидация', gen);
    expectErr(insertLine(nb, band, 0, gen), 'line-id-duplicate');
    expectErr(validateNotebook({ ...nb, lines: [band] }), 'invalid-notebook');
  });
});

// ─── splitTextLine: разделение на лево/право (Т2а S5) ──────────────────────

describe('splitTextLine: разделение текст-строки (Т2а S5)', () => {
  /** Полоса из одной строки с заданной длиной (undefined = вся ширина). */
  function nbWithSoloBand(length?: number): { nb: Notebook; band: TextBand; solo: TextLine } {
    const gen = createIdGenerator();
    let nb = createNotebook('Разделение', gen);
    const solo = createTextLine('Интро', gen, length);
    const band = createTextBand([solo], gen);
    nb = must(insertLine(nb, band, 0, gen));
    return { nb, band, solo };
  }

  it('одинокая строка делится на лево/право: текст в левой, правая пустая и полноценная', () => {
    const { nb, band, solo } = nbWithSoloBand();
    const gen = createIdGenerator();
    const res = splitTextLine(nb, solo.id, gen);
    expectOk(res);
    const split = res.value;
    // Полоса на месте, id полосы не менялся (№19), в ней ровно 2 строки (№6).
    const bands = split.lines.filter((l): l is TextBand => l.kind === 'text-band');
    expect(bands).toHaveLength(1);
    expect(bands[0].id).toBe(band.id);
    expect(bands[0].lines).toHaveLength(2);
    // Левая: тот же id, весь текст, половина ширины (поля не было — 1 → 0.5).
    const [left, right] = bands[0].lines;
    expect(left.id).toBe(solo.id);
    expect(left.text).toBe('Интро');
    expect(left.length).toBe(0.5);
    // Правая: свежий id, пустой текст, та же доля — полноценный член полосы.
    expect(right.id).toBe('tx-1'); // первый id свежего генератора
    expect(right.kind).toBe('text');
    expect(right.text).toBe('');
    expect(right.length).toBe(0.5);
    expectOk(validateNotebook(split));
  });

  it('длина с полем делится пополам; граница «ровно минимум» делится (Т2а A8)', () => {
    // 0.6 → 0.3 + 0.3 (больше минимума), 0.5 → 0.25 + 0.25 (ровно минимум).
    for (const [source, half] of [
      [0.6, 0.3],
      [0.5, MIN_TEXT_LINE_LENGTH],
    ] as const) {
      const { nb, solo } = nbWithSoloBand(source);
      const res = splitTextLine(nb, solo.id, createIdGenerator());
      expectOk(res);
      const band = res.value.lines[0] as TextBand;
      expect(band.lines.map((m) => m.length)).toEqual([half, half]);
      expectOk(validateNotebook(res.value));
    }
  });

  it('неизвестный id — line-not-found', () => {
    const { nb } = nbWithSoloBand();
    expectErr(splitTextLine(nb, 'tx-мёртвый', createIdGenerator()), 'line-not-found');
  });

  it('таб-строка и сама полоса — line-not-text: делится только текст-строка', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Разделение', gen);
    const tab = createTabLine(2, gen);
    const solo = createTextLine('Кода', gen);
    const band = createTextBand([solo], gen);
    nb = must(insertLine(nb, tab, 0, gen));
    nb = must(insertLine(nb, band, 1, gen));
    expectErr(splitTextLine(nb, tab.id, gen), 'line-not-text');
    expectErr(splitTextLine(nb, band.id, gen), 'line-not-text');
  });

  it('строка пары — band-full: в полосе уже 2 строки (Т2а A3)', () => {
    const nb = bandedNotebookFixture();
    const pair = nb.lines.find(
      (l): l is TextBand => l.kind === 'text-band' && l.lines.length === 2,
    );
    if (pair === undefined) {
      throw new Error('фикстура без пары');
    }
    for (const member of pair.lines) {
      expectErr(splitTextLine(nb, member.id, createIdGenerator()), 'band-full');
    }
  });

  it('половина меньше минимума — too-short-to-split (Т2а A8)', () => {
    // 0.4 → 0.2 < минимума; 0.49 → 0.245 — тоже ниже (граница строгая снизу).
    for (const source of [0.4, 0.49]) {
      const { nb, solo } = nbWithSoloBand(source);
      expectErr(splitTextLine(nb, solo.id, createIdGenerator()), 'too-short-to-split');
    }
    // Нулевая длина — валидные данные модели (0..1), но делить нечего.
    const { nb, solo } = nbWithSoloBand(0);
    expectErr(splitTextLine(nb, solo.id, createIdGenerator()), 'too-short-to-split');
  });

  it('отказ не сжигает id (№19): после отказов gen выдаёт непрерывную нумерацию', () => {
    const gen = createIdGenerator();
    const nb = createNotebook('Разделение', gen); // gen → nb-1
    // Отказы на пустой тетради: неизвестный id (line-not-found) — ноль вызовов.
    expectErr(splitTextLine(nb, 'tx-мёртвый', gen), 'line-not-found');
    // Успешная вставка тем же генератором: строка tx-2, полоса tb-3
    // (нумерация сквозная) — сгоревший отказ сдвинул бы её дальше.
    const line = createTextLine('Припев', gen);
    expect(line.id).toBe('tx-2');
    const stored = must(insertLine(nb, line, 0, gen));
    const band = stored.lines[0] as TextBand;
    expect(band.id).toBe('tb-3');
    // Отказ разделения короткой строки — тоже ноль вызовов: следующая
    // сущность от того же генератора получает соседний номер.
    const short = createTextLine('мало', gen, 0.3); // tx-4
    const shortBand = createTextBand([short], gen); // tb-5
    const withShort = must(insertLine(stored, shortBand, 1, gen));
    expect(shortBand.id).toBe('tb-5');
    expectErr(splitTextLine(withShort, short.id, gen), 'too-short-to-split');
    const res = splitTextLine(withShort, (stored.lines[0] as TextBand).lines[0].id, gen);
    expectOk(res);
    const right = (res.value.lines[0] as TextBand).lines[1];
    expect(right.id).toBe('tx-6');
  });

  it('разделение детерминировано (№14): свежие генераторы дают одинаковые тетради', () => {
    const { nb, solo } = nbWithSoloBand(0.6);
    const first = must(splitTextLine(nb, solo.id, createIdGenerator()));
    const second = must(splitTextLine(nb, solo.id, createIdGenerator()));
    expect(first).toEqual(second);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });
});

// ─── editTextLine: правка текста текст-строки (Т2а S8) ──────────────────────

describe('editTextLine: правка текста текст-строки (Т2а S8)', () => {
  /** Полоса «Левая»+«Правая» (длины 0.4/0.6) поверх пустой тетради. */
  function nbWithBand(): { nb: Notebook; band: TextBand; left: TextLine; right: TextLine } {
    const gen = createIdGenerator();
    let nb = createNotebook('Правка текста', gen);
    const left = createTextLine('Левая', gen, 0.4);
    const right = createTextLine('Правая', gen, 0.6);
    const band = createTextBand([left, right], gen);
    nb = must(insertLine(nb, band, 0, gen));
    return { nb, band, left, right };
  }

  it('меняет текст члена полосы: id, доля ширины и сосед не тронуты (Т2а S8)', () => {
    const { nb, band, left, right } = nbWithBand();
    const res = editTextLine(nb, left.id, 'Новый текст');
    expectOk(res);
    const stored = res.value.lines[0];
    expect(stored.kind).toBe('text-band');
    if (stored.kind !== 'text-band') {
      return;
    }
    // Полоса и id членов на месте (№19) — правка не пересоздаёт сущности.
    expect(stored.id).toBe(band.id);
    expect(stored.lines).toHaveLength(2);
    expect(stored.lines[0].id).toBe(left.id);
    expect(stored.lines[0].text).toBe('Новый текст');
    expect(stored.lines[0].length).toBe(0.4); // length не трогается (Т2а §2)
    // Сосед не задет.
    expect(stored.lines[1].id).toBe(right.id);
    expect(stored.lines[1].text).toBe('Правая');
    expect(stored.lines[1].length).toBe(0.6);
    expectOk(validateNotebook(res.value));
  });

  it('пустой после trim — отказ empty-text, тетрадь не мутируется (№6, №27)', () => {
    const { nb } = nbWithBand();
    for (const empty of ['', '   ', '\n\t ']) {
      const res = editTextLine(nb, (nb.lines[0] as TextBand).lines[0].id, empty);
      expectErr(res, 'empty-text');
    }
    // Отказ не оставил следов: та же ссылка тетради.
    expect(nb.lines).toHaveLength(1);
    expect((nb.lines[0] as TextBand).lines[0].text).toBe('Левая');
  });

  it('текст без изменений — no-op: та же ссылка тетради (ADR-0007, решение 3)', () => {
    const { nb } = nbWithBand();
    const res = editTextLine(nb, (nb.lines[0] as TextBand).lines[0].id, 'Левая');
    expectOk(res);
    expect(res.value).toBe(nb); // конвейер не пишет фантомный шаг истории
  });

  it('id вне полос — отказ line-not-found: чужой id и id полосы', () => {
    const { nb, band } = nbWithBand();
    const gen = createIdGenerator();
    const tab = createTabLine(2, gen);
    const withTab = must(insertLine(nb, tab, 1, gen));
    // id таб-строки не текст-строка.
    expectErr(editTextLine(withTab, tab.id, 'текст'), 'line-not-found');
    // id полосы — не id члена.
    expectErr(editTextLine(withTab, band.id, 'текст'), 'line-not-found');
    // Несуществующий id.
    expectErr(editTextLine(withTab, 'tx-ghost', 'текст'), 'line-not-found');
  });
});

// ─── mergeTextLines: объединение соседних текст-строк (Т2а S6) ─────────────

describe('mergeTextLines: объединение текст-строк (Т2а S6)', () => {
  /**
   * Сценарная тетрадь: таб (0) / полоса-пара «Левая» 0.4 + «Правая» 0.6 (1) /
   * полосы-одиночки «Верхняя» 0.5 (2) → «Нижняя» 0.25 (3) → «Кода» без length
   * (4) — все формы полос и обе ориентации объединения под рукой.
   */
  function scenario(): {
    nb: Notebook;
    tab: TabLine;
    pair: TextBand;
    soloA: TextBand;
    soloB: TextBand;
    soloC: TextBand;
  } {
    const gen = createIdGenerator();
    let nb = createNotebook('Объединение', gen);
    const tab = createTabLine(2, gen);
    const pair = createTextBand(
      [createTextLine('Левая', gen, 0.4), createTextLine('Правая', gen, 0.6)],
      gen,
    );
    const soloA = createTextBand([createTextLine('Верхняя', gen, 0.5)], gen);
    const soloB = createTextBand([createTextLine('Нижняя', gen, 0.25)], gen);
    const soloC = createTextBand([createTextLine('Кода', gen)], gen);
    nb = must(insertLine(nb, tab, 0, gen));
    nb = must(insertLine(nb, pair, 1, gen));
    nb = must(insertLine(nb, soloA, 2, gen));
    nb = must(insertLine(nb, soloB, 3, gen));
    nb = must(insertLine(nb, soloC, 4, gen));
    return { nb, tab, pair, soloA, soloB, soloC };
  }

  it('горизонталь: пара одной полосы — сумма длин, тексты через \\n, позиция левой', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Объединение', gen);
    const pair = createTextBand(
      [createTextLine('Левая', gen, 0.25), createTextLine('Правая', gen, 0.35)],
      gen,
    );
    nb = must(insertLine(nb, pair, 0, gen));
    const leftId = pair.lines[0].id;
    const rightId = pair.lines[1].id;
    const res = mergeTextLines(nb, [leftId, rightId]);
    expectOk(res);
    const mergedNb = res.value;
    expect(mergedNb.lines).toHaveLength(1);
    const band = mergedNb.lines[0];
    expect(band.kind).toBe('text-band');
    if (band.kind !== 'text-band') {
      return;
    }
    // id полосы и левой строки сохранены (№19); полоса осталась с одной строкой.
    expect(band.id).toBe(pair.id);
    expect(band.lines).toHaveLength(1);
    expect(band.lines[0].id).toBe(leftId);
    expect(band.lines[0].text).toBe('Левая\nПравая');
    expect(band.lines[0].length).toBe(0.6); // 0.25 + 0.35
    // Правая строка ушла из тетради целиком.
    expect(JSON.stringify(mergedNb)).not.toContain(rightId);
    expectOk(validateNotebook(mergedNb));
  });

  it('горизонталь: сумма 1 — вся ширина, поле length не пишется; порядок списка не важен', () => {
    const { nb, pair } = scenario();
    const [leftId, rightId] = pair.lines.map((m) => m.id);
    const res = mergeTextLines(nb, [rightId, leftId]); // список задом наперёд (№14)
    expectOk(res);
    const band = res.value.lines[1];
    expect(band.kind).toBe('text-band');
    if (band.kind !== 'text-band') {
      return;
    }
    expect(band.lines[0].id).toBe(leftId);
    expect(band.lines[0].text).toBe('Левая\nПравая');
    // 0.4 + 0.6 = 1 — вся ширина: каноническая форма без поля (Т2а §2).
    expect('length' in band.lines[0]).toBe(false);
    expectOk(validateNotebook(res.value));
  });

  it("горизонталь: split → merge восстанавливает текст без фантомного '\\n' (исправление 2026-12-27)", () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Разделение', gen);
    // Строка на всю ширину: splitTextLine отдаёт текст левой половине,
    // правая рождается пустой ('').
    const solo = createTextBand([createTextLine('Куплет первый', gen)], gen);
    nb = must(insertLine(nb, solo, 0, gen));
    const soloBand = nb.lines[0];
    if (soloBand.kind !== 'text-band') {
      throw new Error('полоса не полоса');
    }
    const originalText = soloBand.lines[0].text;
    const split = must(splitTextLine(nb, soloBand.lines[0].id, gen));
    const splitBand = split.lines[0];
    if (splitBand.kind !== 'text-band') {
      throw new Error('полоса не полоса');
    }
    expect(splitBand.lines[1].text).toBe(''); // правая половина пуста
    const [leftId, rightId] = splitBand.lines.map((m) => m.id);
    const res = mergeTextLines(split, [leftId, rightId]);
    expectOk(res);
    const band = res.value.lines[0];
    expect(band.kind).toBe('text-band');
    if (band.kind !== 'text-band') {
      return;
    }
    expect(band.lines).toHaveLength(1);
    // Текст исходной строки восстановлен дословно — без хвостового '\n'
    // (раньше склейка оставляла пустой абзац: лишняя строка переноса в
    // рамке и фантом в сохранённом тексте).
    expect(band.lines[0].text).toBe(originalText);
    // Доля снова на всю ширину (0.5 + 0.5) — каноническая форма без поля.
    expect('length' in band.lines[0]).toBe(false);
    // Обе половины по одной строке — minRows 1: каноническая форма без
    // поля, высота рамки после объединения совпадает с исходной.
    expect('minRows' in band.lines[0]).toBe(false);
    expectOk(validateNotebook(res.value));
  });

  it('горизонталь: пустой текст члена не оставляет пустого абзаца в склейке', () => {
    const nb = {
      version: 1,
      id: 'nb-empty-merge',
      name: 'empty-merge',
      albumId: null,
      lines: [
        {
          kind: 'text-band' as const,
          id: 'b1',
          lines: [
            { kind: 'text' as const, id: 'l1', text: '', length: 0.4 },
            { kind: 'text' as const, id: 'l2', text: 'Текст', length: 0.6 },
          ],
        },
      ],
    };
    // Порядок списка не важен (№14): в документе l1 слева, его текст пуст.
    const merged = mergeTextLines(nb, ['l2', 'l1']);
    if (!merged.ok) throw new Error(`merge отказал: ${merged.error.message}`);
    const band = merged.value.lines[0];
    if (band.kind !== 'text-band') throw new Error('итог не полоса');
    // Пустой текст не порождает пустой абзац ни с одной из сторон.
    expect(band.lines[0].text).toBe('Текст');
  });

  /** Две полосы-одиночки ОДНОЙ доли 0.5 подряд (критерий 3б — одной длины). */
  function equalSoloScenario(): { nb: Notebook; soloA: TextBand; soloB: TextBand } {
    const gen = createIdGenerator();
    let nb = createNotebook('Равные', gen);
    const soloA = createTextBand([createTextLine('Верхняя', gen, 0.5)], gen);
    // Нижний текст длиннее — строк переноса больше, высота другая: слиянию
    // не мешает («любой высоты», критерий 3б).
    const soloB = createTextBand([createTextLine('Нижняя нижняя нижняя', gen, 0.5)], gen);
    nb = must(insertLine(nb, soloA, 0, gen));
    nb = must(insertLine(nb, soloB, 1, gen));
    return { nb, soloA, soloB };
  }

  it('вертикаль: строки одной длины сливаются на месте верхней; высота любая', () => {
    const { nb, soloA, soloB } = equalSoloScenario();
    const topId = soloA.lines[0].id;
    const bottomId = soloB.lines[0].id;
    const res = mergeTextLines(nb, [bottomId, topId]); // порядок списка не важен (№14)
    expectOk(res);
    const mergedNb = res.value;
    // Две полосы стали одной: лента 2 → 1, результат на месте верхней.
    expect(mergedNb.lines).toHaveLength(1);
    const band = mergedNb.lines[0];
    expect(band.kind).toBe('text-band');
    if (band.kind !== 'text-band') {
      return;
    }
    // id верхней полосы и её строки сохранены (№19); высота растёт сама:
    // текст с '\n' даёт строки переноса — модель высоту не хранит (№23).
    expect(band.id).toBe(soloA.id);
    expect(band.lines).toHaveLength(1);
    expect(band.lines[0].id).toBe(topId);
    expect(band.lines[0].text).toBe('Верхняя\nНижняя нижняя нижняя');
    // Длина = ОБЩЕЙ доле набора (критерий 3б; раньше брался максимум).
    expect(band.lines[0].length).toBe(0.5);
    // Нижняя полоса ушла целиком: ни её id, ни id её строки в тетради нет.
    expect(JSON.stringify(mergedNb)).not.toContain(soloB.id);
    expect(JSON.stringify(mergedNb)).not.toContain(bottomId);
    expectOk(validateNotebook(mergedNb));
  });

  it('вертикаль: доля 1 у всех — вся ширина, поле length не пишется (Т2а §2)', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Вся ширина', gen);
    const soloA = createTextBand([createTextLine('Раз', gen)], gen);
    const soloB = createTextBand([createTextLine('Два', gen)], gen);
    nb = must(insertLine(nb, soloA, 0, gen));
    nb = must(insertLine(nb, soloB, 1, gen));
    const res = mergeTextLines(nb, [soloA.lines[0].id, soloB.lines[0].id]);
    expectOk(res);
    const band = res.value.lines[0];
    expect(band.kind).toBe('text-band');
    if (band.kind !== 'text-band') {
      return;
    }
    expect(band.lines[0].text).toBe('Раз\nДва');
    expect('length' in band.lines[0]).toBe(false);
    expectOk(validateNotebook(res.value));
  });

  it('вертикаль: 3+ строк одной длины сливаются; порядок списка не важен (№14)', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Три', gen);
    const soloA = createTextBand([createTextLine('Верхняя', gen, 0.5)], gen);
    const soloB = createTextBand([createTextLine('Средняя', gen, 0.5)], gen);
    const soloC = createTextBand([createTextLine('Кода', gen, 0.5)], gen);
    nb = must(insertLine(nb, soloA, 0, gen));
    nb = must(insertLine(nb, soloB, 1, gen));
    nb = must(insertLine(nb, soloC, 2, gen));
    const res = mergeTextLines(nb, [soloC.lines[0].id, soloA.lines[0].id, soloB.lines[0].id]);
    expectOk(res);
    const mergedNb = res.value;
    expect(mergedNb.lines).toHaveLength(1); // 3 → 1
    const band = mergedNb.lines[0];
    expect(band.kind).toBe('text-band');
    if (band.kind !== 'text-band') {
      return;
    }
    expect(band.id).toBe(soloA.id); // верхняя выживает
    expect(band.lines[0].id).toBe(soloA.lines[0].id);
    // Порядок документа (верх→низ), не порядок списка.
    expect(band.lines[0].text).toBe('Верхняя\nСредняя\nКода');
    expect(band.lines[0].length).toBe(0.5);
    expectOk(validateNotebook(mergedNb));
  });

  it('вертикаль: правые половины двух пар — колонка одна, выживший сосед сдвигается влево', () => {
    // Две пары 0.4+0.6; сливаются ПРАВЫЕ члены: офсет 0.4 у обоих (колонка
    // одна), доля 0.6 у обоих — критерий 3б выполняется для членов полос.
    const gen = createIdGenerator();
    let nb = createNotebook('Половины', gen);
    const pairA = createTextBand(
      [createTextLine('Левая А', gen, 0.4), createTextLine('Правая А', gen, 0.6)],
      gen,
    );
    const pairB = createTextBand(
      [createTextLine('Левая Б', gen, 0.4), createTextLine('Правая Б', gen, 0.6)],
      gen,
    );
    nb = must(insertLine(nb, pairA, 0, gen));
    nb = must(insertLine(nb, pairB, 1, gen));
    const res = mergeTextLines(nb, [pairA.lines[1].id, pairB.lines[1].id]);
    expectOk(res);
    const mergedNb = res.value;
    expect(mergedNb.lines).toHaveLength(2); // полосы не растворились
    const bandA = mergedNb.lines[0];
    const bandB = mergedNb.lines[1];
    expect(bandA.kind).toBe('text-band');
    expect(bandB.kind).toBe('text-band');
    if (bandA.kind !== 'text-band' || bandB.kind !== 'text-band') {
      return;
    }
    // Верхняя полоса: левый сосед жив, правый стал объединённой строкой.
    expect(bandA.id).toBe(pairA.id);
    expect(bandA.lines).toHaveLength(2);
    expect(bandA.lines[0].id).toBe(pairA.lines[0].id);
    expect(bandA.lines[1].id).toBe(pairA.lines[1].id);
    expect(bandA.lines[1].text).toBe('Правая А\nПравая Б');
    expect(bandA.lines[1].length).toBe(0.6);
    // Нижняя полоса не растворилась: выживший левый остаётся, офсет
    // выводится из долей соседей слева — сдвигается к левому краю.
    expect(bandB.id).toBe(pairB.id);
    expect(bandB.lines).toHaveLength(1);
    expect(bandB.lines[0].id).toBe(pairB.lines[0].id);
    expect(JSON.stringify(mergedNb)).not.toContain(pairB.lines[1].id);
    expectOk(validateNotebook(mergedNb));
  });

  it('вертикаль: невидимая разница долей (шум float) не отказ — eps 1e-6', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Шум', gen);
    const soloA = createTextBand([createTextLine('Верхняя', gen, 0.5)], gen);
    const soloB = createTextBand([createTextLine('Нижняя', gen, 0.5 + 1e-9)], gen);
    nb = must(insertLine(nb, soloA, 0, gen));
    nb = must(insertLine(nb, soloB, 1, gen));
    const res = mergeTextLines(nb, [soloA.lines[0].id, soloB.lines[0].id]);
    expectOk(res);
    const band = res.value.lines[0];
    expect(band.kind).toBe('text-band');
    if (band.kind !== 'text-band') {
      return;
    }
    // Длина набора берётся от верхней строки — 0.5.
    expect(band.lines[0].length).toBe(0.5);
    expectOk(validateNotebook(res.value));
  });

  it('отказы по критериям: свой код на каждый признак, модель не мутируется', () => {
    const { nb, tab, pair, soloA, soloC } = scenario();
    const leftId = pair.lines[0].id;
    const rightId = pair.lines[1].id;
    const cases: readonly {
      readonly lineIds: readonly string[];
      readonly code: ModelErrorCode;
      readonly why: string;
    }[] = [
      { lineIds: [], code: 'lines-not-mergeable', why: 'пустой список' },
      { lineIds: [leftId], code: 'lines-not-mergeable', why: 'одна строка' },
      { lineIds: [leftId, leftId], code: 'lines-not-mergeable', why: 'дубли id' },
      { lineIds: [leftId, 'tx-мёртвый'], code: 'lines-not-mergeable', why: 'неизвестный id' },
      { lineIds: [pair.id, leftId], code: 'lines-not-mergeable', why: 'id полосы в списке' },
      {
        lineIds: [tab.id, leftId],
        code: 'line-not-text',
        why: 'критерий 2: таб-строка в списке',
      },
      {
        lineIds: [soloA.lines[0].id, soloC.lines[0].id],
        code: 'merge-not-adjacent',
        why: 'критерий 1: полосы не подряд',
      },
      {
        lineIds: [leftId, soloA.lines[0].id],
        code: 'merge-length-mismatch',
        why: 'критерий 3б: подряд, колонка одна (0 и 0), доли 0.4 и 0.5',
      },
      {
        lineIds: [leftId, rightId, soloA.lines[0].id],
        code: 'merge-not-aligned',
        why: 'критерий 4: угол — колонки 0, 0.4, 0',
      },
      {
        lineIds: [rightId, soloA.lines[0].id],
        code: 'merge-not-aligned',
        why: 'критерий 4: разные колонки (право 0.4 и лево 0)',
      },
    ];
    for (const { lineIds, code, why } of cases) {
      expectErr(mergeTextLines(nb, lineIds), code);
      expect(why).toBeTruthy(); // метка читаема — на случай падения цикла
    }
    // Ни одна попытка не оставила следов: лента целая, пара и полосы на местах.
    expect(nb.lines).toHaveLength(5);
    expect((nb.lines[1] as TextBand).lines).toHaveLength(2);
    expect((nb.lines[3] as TextBand).lines[0].text).toBe('Нижняя');
  });

  it('сумма длин пары больше ширины — отказ: инвариант 0..1 валидации не нарушается', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Объединение', gen);
    const corrupt = createTextBand(
      [createTextLine('А', gen, 0.7), createTextLine('Б', gen, 0.6)],
      gen,
    );
    nb = must(insertLine(nb, corrupt, 0, gen));
    expectErr(
      mergeTextLines(nb, [corrupt.lines[0].id, corrupt.lines[1].id]),
      'lines-not-mergeable',
    );
  });

  it('успех не рождает id (№19): все id результата жили в тетради до объединения', () => {
    const { nb, pair } = scenario();
    const before = new Set<string>([nb.id]);
    for (const line of nb.lines) {
      before.add(line.id);
      if (line.kind === 'text-band') {
        for (const m of line.lines) before.add(m.id);
      } else if (line.kind === 'tab') {
        for (const c of line.columns) {
          before.add(c.id);
          for (const n of c.notes) before.add(n.id);
        }
      }
    }
    const res = mergeTextLines(nb, [pair.lines[0].id, pair.lines[1].id]);
    expectOk(res);
    const collect = (n: Notebook): Set<string> => {
      const ids = new Set<string>([n.id]);
      for (const line of n.lines) {
        ids.add(line.id);
        if (line.kind === 'text-band') {
          for (const m of line.lines) ids.add(m.id);
        } else if (line.kind === 'tab') {
          for (const c of line.columns) {
            ids.add(c.id);
            for (const note of c.notes) ids.add(note.id);
            for (const t of line.texts) ids.add(t.id);
          }
        }
      }
      return ids;
    };
    const after = collect(res.value);
    for (const id of after) {
      expect(before.has(id)).toBe(true); // свежих id нет — gen не участвует
    }
  });
});

// ─── resolveTextLineResizeShare: резолвер «ребро → доля» (Т2а S7) ───────────

describe('resolveTextLineResizeShare: резолвер px→доля (Т2а S7, A8)', () => {
  const W = 400; // ширина полной доли (доля = 1), px

  it('проход без клампов: позиция ребра переводится в долю 1:1', () => {
    // Ребро на оси + 0.25·W → доля 0.25; на оси + 0.6·W → 0.6.
    expect(resolveTextLineResizeShare({ edgeXPx: 100, lineStartPx: 0, bandWidthPx: W })).toBe(0.25);
    expect(resolveTextLineResizeShare({ edgeXPx: 240, lineStartPx: 0, bandWidthPx: W })).toBe(0.6);
    // Смещённый сегмент: старт 0.4·W, ребро на 0.7·W → доля 0.3.
    expect(
      resolveTextLineResizeShare({ edgeXPx: 280, lineStartPx: 160, bandWidthPx: W }),
    ).toBeCloseTo(0.3, 12);
  });

  it('кламп минимума A8: доля ниже 0.25 не отпускается', () => {
    expect(resolveTextLineResizeShare({ edgeXPx: 1, lineStartPx: 0, bandWidthPx: W })).toBe(
      MIN_TEXT_LINE_LENGTH,
    );
    expect(resolveTextLineResizeShare({ edgeXPx: -50, lineStartPx: 0, bandWidthPx: W })).toBe(
      MIN_TEXT_LINE_LENGTH,
    );
  });

  it('кламп края документа: без соседа максимум — вся ширина (доля 1)', () => {
    expect(resolveTextLineResizeShare({ edgeXPx: 100500, lineStartPx: 0, bandWidthPx: W })).toBe(1);
    expect(resolveTextLineResizeShare({ edgeXPx: 400, lineStartPx: 0, bandWidthPx: W })).toBe(1);
  });

  it('зеркальный кламп края (2026-12-12): без соседа максимум — 1 − офсет строки', () => {
    // Пережилец удаления (офсет 0.4): ребро за краем документа зажимается
    // до 1 − 0.4 = 0.6 — рост за правый край невозможен.
    expect(
      resolveTextLineResizeShare({ edgeXPx: 100500, lineStartPx: 0.4 * W, bandWidthPx: W }),
    ).toBeCloseTo(0.6, 12);
    // «Правая скользящая» на офсете ½: максимум ½.
    expect(
      resolveTextLineResizeShare({ edgeXPx: 100500, lineStartPx: 0.5 * W, bandWidthPx: W }),
    ).toBeCloseTo(0.5, 12);
    // Внутри клампа — перевод 1:1 без зажима.
    expect(
      resolveTextLineResizeShare({ edgeXPx: 0.7 * W, lineStartPx: 0.4 * W, bandWidthPx: W }),
    ).toBeCloseTo(0.3, 12);
    // При офсете И соседе работает сильнейший кламп: офсет 0.5, сосед 0.3 →
    // min(0.5, 0.7) = 0.5 (край документа сильнее клампа соседа).
    expect(
      resolveTextLineResizeShare({
        edgeXPx: 100500,
        lineStartPx: 0.5 * W,
        bandWidthPx: W,
        neighborLength: 0.3,
      }),
    ).toBeCloseTo(0.5, 12);
  });

  it('регрессия оси (2026-12-13): lineStartPx от левого края документа — офсет считается ОТ ОСИ', () => {
    // Точные числа с эмулятора: ось 118.5, полоса 1043, член с офсетом
    // 0.404 → lineStartPx = 118.5 + 0.404·1043 ≈ 540. Кламп «край
    // документа» = 1 − 0.404 ≈ 0.596: строка МОЖЕТ расти до края. Прежняя
    // формула без оси давала максимум 1 − 540/1043 ≈ 0.482 < текущей доли —
    // любой драг вправо усаживал строку (поймано на устройстве).
    const axis = 118.5;
    const bw = 1043;
    const start = axis + 0.404 * bw;
    expect(
      resolveTextLineResizeShare({
        edgeXPx: 100500,
        lineStartPx: start,
        bandWidthPx: bw,
        axisXPx: axis,
      }),
    ).toBeCloseTo(0.596, 3);
    // Внутри клампа — точный рост: кромка кодирует длину от старта сегмента.
    expect(
      resolveTextLineResizeShare({
        edgeXPx: start + 0.504 * bw,
        lineStartPx: start,
        bandWidthPx: bw,
        axisXPx: axis,
      }),
    ).toBeCloseTo(0.504, 3);
    // Ось не передана (text-only/тесты) — прежнее поведение от 0.
    expect(
      resolveTextLineResizeShare({ edgeXPx: 100500, lineStartPx: 0.4 * W, bandWidthPx: W }),
    ).toBeCloseTo(0.6, 12);
    // Вырожденная ось (не число) — трактуется как 0, тотальность сохранена.
    expect(
      resolveTextLineResizeShare({
        edgeXPx: 100500,
        lineStartPx: 0.4 * W,
        bandWidthPx: W,
        axisXPx: Number.NaN,
      }),
    ).toBeCloseTo(0.6, 12);
  });

  it('кламп соседа: у пары максимум — 1 − доля соседа (правая скользит, A4)', () => {
    // Сосед 0.3 → максимум 0.7; сырая доля 0.9 зажимается до 0.7.
    expect(
      resolveTextLineResizeShare({
        edgeXPx: 360,
        lineStartPx: 0,
        bandWidthPx: W,
        neighborLength: 0.3,
      }),
    ).toBeCloseTo(0.7, 12);
    // Внутри клампов — точное значение.
    expect(
      resolveTextLineResizeShare({
        edgeXPx: 250,
        lineStartPx: 0,
        bandWidthPx: W,
        neighborLength: 0.3,
      }),
    ).toBeCloseTo(0.625, 12);
  });

  it('сосед шире минимума: минимум A8 сильнее клампа соседа', () => {
    // Сосед 0.9 → кламп соседа дал бы 0.1 < минимума — возвращается минимум.
    expect(
      resolveTextLineResizeShare({
        edgeXPx: 10,
        lineStartPx: 0,
        bandWidthPx: W,
        neighborLength: 0.9,
      }),
    ).toBe(MIN_TEXT_LINE_LENGTH);
  });

  it('тотальность: вырожденные входы дают минимум, ничего не бросают', () => {
    const min = MIN_TEXT_LINE_LENGTH;
    expect(
      resolveTextLineResizeShare({ edgeXPx: Number.NaN, lineStartPx: 0, bandWidthPx: W }),
    ).toBe(min);
    expect(resolveTextLineResizeShare({ edgeXPx: Infinity, lineStartPx: 0, bandWidthPx: W })).toBe(
      min,
    ); // бесконечное ребро — вырожденный вход, тотальный минимум
    expect(
      resolveTextLineResizeShare({ edgeXPx: 100, lineStartPx: Number.NaN, bandWidthPx: W }),
    ).toBe(min);
    expect(resolveTextLineResizeShare({ edgeXPx: 100, lineStartPx: 0, bandWidthPx: 0 })).toBe(min);
    expect(resolveTextLineResizeShare({ edgeXPx: 100, lineStartPx: 0, bandWidthPx: -5 })).toBe(min);
    expect(
      resolveTextLineResizeShare({
        edgeXPx: 100,
        lineStartPx: 0,
        bandWidthPx: W,
        neighborLength: Number.NaN,
      }),
    ).toBeCloseTo(0.25, 12); // вырожденный сосед игнорируется — клампы обычные
  });

  it('детерминирована (№14): те же входы — та же доля', () => {
    const input = { edgeXPx: 233, lineStartPx: 40, bandWidthPx: W, neighborLength: 0.4 };
    expect(resolveTextLineResizeShare(input)).toBe(resolveTextLineResizeShare(input));
  });
});

// ─── textLineNeighborLength: сосед справа (Т2а S7) ──────────────────────────

describe('textLineNeighborLength: доля соседа справа (Т2а S7)', () => {
  /** Полоса «лево 0.4» + «право» (без поля = вся ширина). */
  function nbWithPair(): { nb: Notebook; left: TextLine; right: TextLine } {
    const gen = createIdGenerator();
    let nb = createNotebook('Сосед', gen);
    const left = createTextLine('Лево', gen, 0.4);
    const right = createTextLine('Право', gen);
    nb = must(insertLine(nb, createTextBand([left, right], gen), 0, gen));
    return { nb, left, right };
  }

  it('у левой пары — доля правой; без поля = вся ширина (1)', () => {
    const { nb, left, right } = nbWithPair();
    expect(textLineNeighborLength(nb, left.id)).toBe(1); // право без поля
    expect(textLineNeighborLength(nb, right.id)).toBeNull(); // правее соседа нет
  });

  it('одинокая строка и неизвестный id — null (соседа нет)', () => {
    const { nb, left, right } = nbWithPair();
    const gen = createIdGenerator();
    const solo = createTextLine('Соло', gen, 0.5);
    const withSolo = must(insertLine(nb, createTextBand([solo], gen), 1, gen));
    expect(textLineNeighborLength(withSolo, solo.id)).toBeNull();
    expect(textLineNeighborLength(withSolo, left.id)).toBe(1);
    expect(textLineNeighborLength(withSolo, right.id)).toBeNull();
    expect(textLineNeighborLength(withSolo, 'tx-мёртвый')).toBeNull();
  });

  it('доля с полем берётся из поля', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Поля', gen);
    const a = createTextLine('А', gen, 0.3);
    const b = createTextLine('Б', gen, 0.5);
    nb = must(insertLine(nb, createTextBand([a, b], gen), 0, gen));
    expect(textLineNeighborLength(nb, a.id)).toBe(0.5);
  });
});

// ─── resizeTextLine: изменение длины (Т2а S7) ───────────────────────────────

describe('resizeTextLine: изменение длины текст-строки (Т2а S7)', () => {
  /** Полоса «лево 0.4» + «право 0.6» поверх пустой тетради. */
  function nbWithPair(): { nb: Notebook; band: TextBand; left: TextLine; right: TextLine } {
    const gen = createIdGenerator();
    let nb = createNotebook('Размер', gen);
    const left = createTextLine('Лево', gen, 0.4);
    const right = createTextLine('Право', gen, 0.6);
    const band = createTextBand([left, right], gen);
    nb = must(insertLine(nb, band, 0, gen));
    return { nb, band, left, right };
  }

  /** Полоса из одной строки с заданной длиной (undefined = вся ширина). */
  function nbWithSolo(length?: number): { nb: Notebook; solo: TextLine } {
    const gen = createIdGenerator();
    let nb = createNotebook('Размер', gen);
    const solo = createTextLine('Соло', gen, length);
    nb = must(insertLine(nb, createTextBand([solo], gen), 0, gen));
    return { nb, solo };
  }

  it('одинокая строка: длина меняется, id строки/полосы и текст на месте', () => {
    const { nb, solo } = nbWithSolo(0.6);
    const res = resizeTextLine(nb, solo.id, 0.75);
    expectOk(res);
    const band = res.value.lines[0] as TextBand;
    expect(band.id).toBe((nb.lines[0] as TextBand).id);
    expect(band.lines).toHaveLength(1);
    const resized = band.lines[0];
    expect(resized.id).toBe(solo.id);
    expect(resized.text).toBe('Соло');
    expect(resized.length).toBe(0.75);
    expectOk(validateNotebook(res.value));
  });

  it('у пары тяга внутренней границы меняет только ЛЕВУЮ: правая скользит с сохранением длины (A4)', () => {
    const { nb, left, right } = nbWithPair();
    const res = resizeTextLine(nb, left.id, 0.3);
    expectOk(res);
    const band = res.value.lines[0] as TextBand;
    const [newLeft, newRight] = band.lines;
    expect(newLeft.id).toBe(left.id);
    expect(newLeft.length).toBe(0.3);
    // Правая: id, текст и ДОЛЯ не тронуты — её сдвиг влево (0.3 + 0.6 = 0.9,
    // упор в край документа остаётся воздухом справа) чисто рендерный (№23).
    expect(newRight.id).toBe(right.id);
    expect(newRight.text).toBe(right.text);
    expect(newRight.length).toBe(0.6);
    expect(newRight).toBe(right); // та же ссылка — сосед не пересобирался
    expectOk(validateNotebook(res.value));
  });

  it('правый член пары тоже меняется: своей правой кромкой до края документа', () => {
    const { nb, right } = nbWithPair();
    const res = resizeTextLine(nb, right.id, 0.5);
    expectOk(res);
    const band = res.value.lines[0] as TextBand;
    expect(band.lines[0].length).toBe(0.4); // левая не тронута
    expect(band.lines[1].length).toBe(0.5);
    expect(band.lines[1].id).toBe(right.id);
  });

  it('длина 1 пишется канонично — БЕЗ поля length («нет поля = вся ширина», §2)', () => {
    const { nb, solo } = nbWithSolo(0.5);
    const res = resizeTextLine(nb, solo.id, 1);
    expectOk(res);
    const band = res.value.lines[0] as TextBand;
    expect(band.lines[0].length).toBeUndefined();
    expect(Object.keys(band.lines[0]).sort()).toEqual(['id', 'kind', 'text']);
  });

  it('no-op: длина без изменений — та же ссылка тетради (ADR-0007, решение 3)', () => {
    const { nb, solo } = nbWithSolo(0.5);
    const res = resizeTextLine(nb, solo.id, 0.5);
    expectOk(res);
    expect(res.value).toBe(nb);
    // И эквивалент «без поля = 1»: строка без поля → доля 1 — no-op.
    const { nb: nbFull, solo: soloFull } = nbWithSolo();
    const resFull = resizeTextLine(nbFull, soloFull.id, 1);
    expectOk(resFull);
    expect(resFull.value).toBe(nbFull);
  });

  it('неизвестный id — line-not-found', () => {
    const { nb } = nbWithSolo();
    expectErr(resizeTextLine(nb, 'tx-мёртвый', 0.5), 'line-not-found');
  });

  it('таб-строка и сама полоса — line-not-text: размер доступен только текст-строкам', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Размер', gen);
    const tab = createTabLine(2, gen);
    const solo = createTextLine('Соло', gen);
    const band = createTextBand([solo], gen);
    nb = must(insertLine(nb, tab, 0, gen));
    nb = must(insertLine(nb, band, 1, gen));
    expectErr(resizeTextLine(nb, tab.id, 0.5), 'line-not-text');
    expectErr(resizeTextLine(nb, band.id, 0.5), 'line-not-text');
  });

  it('длина вне [минимум, 1] — invalid-length (Т2а A8)', () => {
    const { nb, solo } = nbWithSolo();
    expectErr(resizeTextLine(nb, solo.id, MIN_TEXT_LINE_LENGTH - 0.01), 'invalid-length');
    expectErr(resizeTextLine(nb, solo.id, 0), 'invalid-length');
    expectErr(resizeTextLine(nb, solo.id, 1.01), 'invalid-length');
    expectErr(resizeTextLine(nb, solo.id, -2), 'invalid-length');
    expectErr(resizeTextLine(nb, solo.id, Number.NaN), 'invalid-length');
    expectErr(resizeTextLine(nb, solo.id, Infinity), 'invalid-length');
  });

  it('сумма с соседом за краем документа — invalid-length (кламп соседа, A4)', () => {
    const { nb, left, right } = nbWithPair(); // 0.4 + 0.6 = 1
    // Левая до 0.5: 0.5 + 0.6 = 1.1 > 1 — правая вылезла бы за край.
    expectErr(resizeTextLine(nb, left.id, 0.5), 'invalid-length');
    // Граница включена: ровно 0.4 + 0.6 = 1 — допустимо (и это no-op).
    const boundary = resizeTextLine(nb, left.id, 0.4);
    expectOk(boundary);
    expect(boundary.value).toBe(nb);
    // Правый член (офсет 0.4 из упаковки, соседа справа нет): зеркальный
    // кламп края — рост до 1 означал бы 0.4 + 1 = 1.4 за краем (ревизия
    // 2026-12-12 «правая скользящая не уезжает за правый край»).
    expectErr(resizeTextLine(nb, right.id, 1), 'invalid-length');
  });

  it('зеркальный кламп: строка с офсетом не растягивается за край документа (2026-12-12)', () => {
    // Пережилец удаления: полоса из одной строки с явным офсетом 0.5, доля 0.5.
    const gen = createIdGenerator();
    let nb = createNotebook('Зеркало', gen);
    const survivor: TextLine = { ...createTextLine('Пережилец', gen, 0.5), offset: 0.5 };
    nb = must(insertLine(nb, createTextBand([survivor], gen), 0, gen));
    // Рост за край: 0.5 + 0.6 = 1.1 — отказ.
    expectErr(resizeTextLine(nb, survivor.id, 0.6), 'invalid-length');
    // Граница включена: ровно до края (0.5 + 0.5 = 1) — это no-op (уже 0.5).
    const boundary = resizeTextLine(nb, survivor.id, 0.5);
    expectOk(boundary);
    expect(boundary.value).toBe(nb);
    // «Правая скользящая» пары без явного офсета: левую сжали до 0.3
    // (сумма 0.9, воздух справа) — правая сидит на эффективном офсете 0.3.
    const { nb: nbPair, left, right } = nbWithPair();
    const shrunk = must(resizeTextLine(nbPair, left.id, 0.3));
    // Рост её правой кромкой ровно до края: 0.3 + 0.7 = 1 — допустимо…
    const grown = resizeTextLine(shrunk, right.id, 0.7);
    expectOk(grown);
    expect((grown.value.lines[0] as TextBand).lines[1].length).toBe(0.7);
    expectOk(validateNotebook(grown.value));
    // …а дальше края — нет: 0.3 + 0.75 = 1.05 — отказ.
    expectErr(resizeTextLine(grown.value, right.id, 0.75), 'invalid-length');
  });

  it('отказ не мутирует тетрадь: исходная ссылка и содержимое нетронуты', () => {
    const { nb, left } = nbWithPair();
    const snapshot = JSON.stringify(nb);
    expectErr(resizeTextLine(nb, left.id, 0.99), 'invalid-length');
    expectErr(resizeTextLine(nb, 'tx-мёртвый', 0.5), 'line-not-found');
    expect(JSON.stringify(nb)).toBe(snapshot);
  });

  it('детерминировано (№14): те же входы — структурно одинаковый результат', () => {
    const { nb, solo } = nbWithSolo(0.6);
    const first = must(resizeTextLine(nb, solo.id, 0.8));
    const second = must(resizeTextLine(nb, solo.id, 0.8));
    expect(first).toEqual(second);
    expect(JSON.stringify(first)).toBe(JSON.stringify(second));
  });
});

// ─── minRows: высота вертикального объединения = сумма (правка 2026-12-06) ──

describe('mergeTextLines minRows (правка «высота = сумма», ревизия №23)', () => {
  const band = (id: string, memberId: string, text: string, minRows?: number) => ({
    kind: 'text-band' as const,
    id,
    lines: [
      { kind: 'text' as const, id: memberId, text, ...(minRows === undefined ? {} : { minRows }) },
    ],
  });
  const notebookOf = (...bands: Notebook['lines']) => ({
    version: 1,
    id: 'nb-minrows',
    name: 'minRows',
    albumId: null,
    lines: bands,
  });

  it('вертикаль без измерений: два однострочных члена дают minRows = 2', () => {
    const nb = notebookOf(band('b1', 'l1', 'A'), band('b2', 'l2', 'B'));
    const merged = mergeTextLines(nb, ['l1', 'l2']);
    if (!merged.ok) throw new Error(`merge отказал: ${merged.error.message}`);
    const member = merged.value.lines[0];
    if (member.kind !== 'text-band') throw new Error('итог не полоса');
    expect(member.lines[0].minRows).toBe(2);
    expect(member.lines[0].text).toBe('A\nB');
  });

  it('цепочка: minRows 2 (прошлое объединение) + однострочный → 3', () => {
    const nb = notebookOf(band('b1', 'l1', 'A\nB', 2), band('b2', 'l2', 'C'));
    const merged = mergeTextLines(nb, ['l1', 'l2']);
    if (!merged.ok) throw new Error(`merge отказал: ${merged.error.message}`);
    const member = merged.value.lines[0];
    if (member.kind !== 'text-band') throw new Error('итог не полоса');
    expect(member.lines[0].minRows).toBe(3);
  });

  it('memberRows уточняет: 1+2 по измеренному переносу → 3', () => {
    const nb = notebookOf(band('b1', 'l1', 'A'), band('b2', 'l2', 'B C'));
    const merged = mergeTextLines(nb, ['l1', 'l2'], { l2: 2 });
    if (!merged.ok) throw new Error(`merge отказал: ${merged.error.message}`);
    const member = merged.value.lines[0];
    if (member.kind !== 'text-band') throw new Error('итог не полоса');
    expect(member.lines[0].minRows).toBe(3);
  });

  it('memberRows c сохранённым минимумом: max(измерено, minRows) члена', () => {
    const nb = notebookOf(band('b1', 'l1', 'A', 3), band('b2', 'l2', 'B'));
    const merged = mergeTextLines(nb, ['l1', 'l2'], { l1: 1, l2: 1 });
    if (!merged.ok) throw new Error(`merge отказал: ${merged.error.message}`);
    const member = merged.value.lines[0];
    if (member.kind !== 'text-band') throw new Error('итог не полоса');
    expect(member.lines[0].minRows).toBe(4); // 3 + 1
  });

  it('горизонталь: minRows = максимуму членов', () => {
    const nb = notebookOf({
      kind: 'text-band',
      id: 'b1',
      lines: [
        { kind: 'text', id: 'l1', text: 'A', length: 0.5, minRows: 3 },
        { kind: 'text', id: 'l2', text: 'B', length: 0.5 },
      ],
    });
    const merged = mergeTextLines(nb, ['l1', 'l2']);
    if (!merged.ok) throw new Error(`merge отказал: ${merged.error.message}`);
    const member = merged.value.lines[0];
    if (member.kind !== 'text-band') throw new Error('итог не полоса');
    expect(member.lines[0].minRows).toBe(3);
  });

  it('memberRows {1,1}: minRows = 2 — СУММА членов, не максимум', () => {
    const nb = notebookOf(band('b1', 'l1', 'A'), band('b2', 'l2', 'B'));
    const merged = mergeTextLines(nb, ['l1', 'l2'], { l1: 1, l2: 1 });
    if (!merged.ok) throw new Error(`merge отказал: ${merged.error.message}`);
    const member = merged.value.lines[0];
    if (member.kind !== 'text-band') throw new Error('итог не полоса');
    expect(member.lines[0].minRows).toBe(2);
  });

  it('memberRows не целое/меньше 1 — invalid-notebook, тетрадь не тронута', () => {
    const nb = notebookOf(band('b1', 'l1', 'A'), band('b2', 'l2', 'B'));
    const bad1 = mergeTextLines(nb, ['l1', 'l2'], { l1: 0 });
    const bad2 = mergeTextLines(nb, ['l1', 'l2'], { l2: 1.5 });
    expect(bad1.ok).toBe(false);
    expect(bad2.ok).toBe(false);
    if (!bad1.ok) expect(bad1.error.code).toBe('invalid-notebook');
    expect(nb.lines[0].kind === 'text-band' && nb.lines[0].lines[0].text).toBe('A');
  });

  it('splitTextLine копирует minRows обоим членам', () => {
    const gen = createIdGenerator();
    const nb = notebookOf(band('b1', 'l1', 'Длинный текст строки для деления', 2));
    const split = splitTextLine(nb, 'l1', gen);
    if (!split.ok) throw new Error(`split отказал: ${split.error.message}`);
    const bandOut = split.value.lines[0];
    if (bandOut.kind !== 'text-band') throw new Error('итог не полоса');
    expect(bandOut.lines).toHaveLength(2);
    expect(bandOut.lines[0].minRows).toBe(2);
    expect(bandOut.lines[1].minRows).toBe(2);
  });
});

// ─── offset: удаление члена пары не сдвигает соседа (правка 2026-12-06) ────

describe('deleteLines offset (правка «удаление без сдвига»)', () => {
  const pairNotebook = () => ({
    version: 1,
    id: 'nb-offset',
    name: 'offset',
    albumId: null,
    lines: [
      {
        kind: 'text-band' as const,
        id: 'b1',
        lines: [
          { kind: 'text' as const, id: 'left', text: 'Л', length: 0.5 },
          { kind: 'text' as const, id: 'right', text: 'П', length: 0.5 },
        ],
      },
    ],
  });

  it('удалили левого: правому пишется offset = ½ (столбец сохранён)', () => {
    const del = deleteLines(pairNotebook(), ['left']);
    if (!del.ok) throw new Error(`delete отказал: ${del.error.message}`);
    const band = del.value.lines[0];
    if (band.kind !== 'text-band') throw new Error('итог не полоса');
    expect(band.lines).toHaveLength(1);
    expect(band.lines[0].id).toBe('right');
    expect(band.lines[0].offset).toBe(0.5);
    expect(band.lines[0].length).toBe(0.5);
  });

  it('удалили правого: левый у края — каноническая форма без поля offset', () => {
    const del = deleteLines(pairNotebook(), ['right']);
    if (!del.ok) throw new Error(`delete отказал: ${del.error.message}`);
    const band = del.value.lines[0];
    if (band.kind !== 'text-band') throw new Error('итог не полоса');
    expect(band.lines[0].id).toBe('left');
    expect('offset' in band.lines[0]).toBe(false);
  });

  it('удаление при уже явном офсете: колонка = offset выжившего', () => {
    const nb = {
      version: 1,
      id: 'nb-offset2',
      name: 'offset2',
      albumId: null,
      lines: [
        {
          kind: 'text-band' as const,
          id: 'b1',
          lines: [
            { kind: 'text' as const, id: 'a', text: 'А', length: 0.3, offset: 0.2 },
            { kind: 'text' as const, id: 'b', text: 'Б', length: 0.5 },
          ],
        },
      ],
    };
    const del = deleteLines(nb, ['a']);
    if (!del.ok) throw new Error(`delete отказал: ${del.error.message}`);
    const band = del.value.lines[0];
    if (band.kind !== 'text-band') throw new Error('итог не полоса');
    expect(band.lines[0].offset).toBe(0.5);
  });

  it('горизонтальный merge переносит offset левой; вертикаль — offset верхней', () => {
    const horizontal = {
      version: 1,
      id: 'nb-h',
      name: 'h',
      albumId: null,
      lines: [
        {
          kind: 'text-band' as const,
          id: 'b1',
          lines: [
            { kind: 'text' as const, id: 'l1', text: 'A', length: 0.5, offset: 0.5 },
            { kind: 'text' as const, id: 'l2', text: 'B', length: 0.5 },
          ],
        },
      ],
    };
    const mergedH = mergeTextLines(horizontal, ['l1', 'l2']);
    if (!mergedH.ok) throw new Error(`merge отказал: ${mergedH.error.message}`);
    const bandH = mergedH.value.lines[0];
    if (bandH.kind !== 'text-band') throw new Error('итог не полоса');
    expect(bandH.lines[0].offset).toBe(0.5);
  });
});

describe('mergeTextLines offset-колонка (вертикаль после удаления)', () => {
  it('две строки в колонке ½ (offset=½ после удаления) объединяются по вертикали', () => {
    const bandWithOffset = (id: string, memberId: string) => ({
      kind: 'text-band' as const,
      id,
      lines: [
        {
          kind: 'text' as const,
          id: memberId,
          text: `Т${memberId}`,
          length: 0.5,
          offset: 0.5,
        },
      ],
    });
    const nb = {
      version: 1,
      id: 'nb-col',
      name: 'col',
      albumId: null,
      lines: [bandWithOffset('b1', 'l1'), bandWithOffset('b2', 'l2')],
    };
    const merged = mergeTextLines(nb, ['l1', 'l2']);
    if (!merged.ok) throw new Error(`merge отказал: ${merged.error.message}`);
    const band = merged.value.lines[0];
    if (band.kind !== 'text-band') throw new Error('итог не полоса');
    expect(band.lines[0].offset).toBe(0.5);
    expect(band.lines[0].text).toBe('Тl1\nТl2');
  });

  it('строки на разных колонках (offset ≠) — merge-not-aligned', () => {
    const nb = {
      version: 1,
      id: 'nb-col2',
      name: 'col2',
      albumId: null,
      lines: [
        {
          kind: 'text-band' as const,
          id: 'b1',
          lines: [
            {
              kind: 'text' as const,
              id: 'l1',
              text: 'A',
              length: 0.5,
              offset: 0.5,
            },
          ],
        },
        {
          kind: 'text-band' as const,
          id: 'b2',
          lines: [{ kind: 'text' as const, id: 'l2', text: 'B', length: 0.5 }],
        },
      ],
    };
    const merged = mergeTextLines(nb, ['l1', 'l2']);
    expect(merged.ok).toBe(false);
    if (!merged.ok) expect(merged.error.code).toBe('merge-not-aligned');
  });
});

// ─── replaceColumns: замена диапазона колонок из буфера (Т6, этап 7) ────────

describe('replaceColumns (Т6: типизированный буфер)', () => {
  /**
   * Тетрадь «две таб-строки»: первая — 4 колонки (у второй аккорд из двух
   * нот, тексты на первой/второй/третьей), вторая — 2 пустые колонки.
   * Генератор возвращается наружу: операции в тестах идут по ОДНОМУ gen'у
   * фикстуры — та же сессионная нумерация, что в проде (№19), иначе клоны
   * от свежего gen'а сталкиваются с выжившими id (сквозной счётчик).
   */
  function twoTabLines(): {
    nb: Notebook;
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
    nb = must(addColumnText(nb, a.id, a.columns[0]!.id, 'Бц1', gen));
    nb = must(addColumnText(nb, a.id, a.columns[1]!.id, 'Бц2', gen));
    nb = must(addColumnText(nb, a.id, a.columns[2]!.id, 'Бц3', gen));
    return { nb, a, b, gen };
  }

  /** Фрагмент буфера: колонки+тексты строки по явным id колонок (снимок Т6). */
  function fragmentOf(nb: Notebook, lineId: string, columnIds: string[]): ColumnsFragment {
    const line = nb.lines.find((l) => l.id === lineId);
    if (line === undefined || line.kind !== 'tab') {
      throw new Error('фикстура: строка не найдена');
    }
    return {
      columns: line.columns.filter((c) => columnIds.includes(c.id)),
      texts: line.texts.filter((t) => columnIds.includes(t.columnId)),
    };
  }

  it('заменяет диапазон клонами: новые id колонок, нот и текстов; контент сохранён', () => {
    const { nb, a, gen } = twoTabLines();
    const source = a.columns[1]!; // аккорд + текст «Бц2»
    const frag = fragmentOf(nb, a.id, [source.id]);
    const res = replaceColumns(nb, a.id, [a.columns[2]!.id, a.columns[3]!.id], frag, gen);
    expectOk(res);
    const line = res.value.lines[0] as TabLine;
    // Было 4 колонки, диапазон из двух заменён одной: стало 3.
    expect(line.columns.length).toBe(3);
    const clone = line.columns[2]!;
    expect(clone.id).not.toBe(source.id);
    expect(clone.kind).toBe('content');
    // Ноты пережили клон: струны и лады те же, id — свежие.
    expect(clone.notes.map((n) => [n.stringIndex, n.fret])).toEqual([
      [0, 3],
      [1, 5],
    ]);
    for (const note of clone.notes) {
      expect(source.notes.some((n) => n.id === note.id)).toBe(false);
    }
    // Текст клона: новый id текста, columnId — id клона, содержимое то же.
    const cloneTexts = line.texts.filter((t) => t.columnId === clone.id);
    expect(cloneTexts.map((t) => t.text)).toEqual(['Бц2']);
    // Источник не задет: колонка и её текст на месте.
    expect(line.columns.some((c) => c.id === source.id)).toBe(true);
    expect(line.texts.some((t) => t.columnId === source.id)).toBe(true);
    // Тексты заменённого диапазона ушли каскадом (№19): «Бц3» была на col3.
    expect(line.texts.some((t) => t.text === 'Бц3')).toBe(false);
    // Глобальная уникальность id не нарушена (№19), счётчик gen'а честный:
    // расход 1 колонка + 2 ноты + 1 текст — следующая сущность без пропусков.
    expectOk(validateNotebook(res.value));
    const probe = createTabLine(1, gen);
    expect(probe.columns[0]!.id).toBe('c-19');
    expect(probe.id).toBe('tl-20');
  });

  it('вставляет блок на место самой левой колонки диапазона (порядок фрагмента)', () => {
    const { nb, a, gen } = twoTabLines();
    const frag = fragmentOf(nb, a.id, [a.columns[1]!.id, a.columns[2]!.id]);
    const res = replaceColumns(nb, a.id, [a.columns[0]!.id, a.columns[1]!.id], frag, gen);
    expectOk(res);
    const line = res.value.lines[0] as TabLine;
    expect(line.columns.length).toBe(4);
    // Блок из двух клонов встал на индекс 0; хвост — старые третья/четвёртая.
    expect(line.columns[0]!.id).not.toBe(a.columns[1]!.id);
    expect(line.columns[1]!.id).not.toBe(a.columns[2]!.id);
    expect(line.columns[2]!.id).toBe(a.columns[2]!.id);
    expect(line.columns[3]!.id).toBe(a.columns[3]!.id);
    // Порядок внутри блока — порядок фрагмента: ноты аккорда в первой клоне.
    expect(line.columns[0]!.notes.length).toBe(2);
    expect(line.columns[1]!.notes.length).toBe(0);
    expectOk(validateNotebook(res.value));
  });

  it('повторная вставка того же фрагмента — без конфликтов id (тетрадь валидна)', () => {
    const { nb, a, b, gen } = twoTabLines();
    const frag = fragmentOf(nb, a.id, [a.columns[1]!.id]);
    // Обе вставки — одним сессионным gen'ом (прод-семантика): id продолжают
    // сквозную нумерацию, повторный фрагмент конфликтов не даёт (№19).
    const first = replaceColumns(nb, b.id, [b.columns[0]!.id], frag, gen);
    expectOk(first);
    const lineB1 = first.value.lines[1] as TabLine;
    const second = replaceColumns(first.value, b.id, [lineB1.columns[0]!.id], frag, gen);
    expectOk(second);
    const lineB2 = second.value.lines[1] as TabLine;
    expect(lineB2.columns.length).toBe(2);
    expect(lineB2.columns[0]!.id).not.toBe(lineB1.columns[0]!.id);
    expect(lineB2.columns[0]!.notes[0]!.id).not.toBe(lineB1.columns[0]!.notes[0]!.id);
    expectOk(validateNotebook(second.value));
  });

  it('колонка-черта в фрагменте переживает замену (без нот и текстов, №18)', () => {
    const { nb, a, gen } = twoTabLines();
    const withBar = must(setBarline(nb, a.id, a.columns[3]!.id));
    const frag = fragmentOf(withBar, a.id, [a.columns[3]!.id]);
    const res = replaceColumns(withBar, a.id, [a.columns[0]!.id], frag, gen);
    expectOk(res);
    const line = res.value.lines[0] as TabLine;
    expect(line.columns[0]!.kind).toBe('barline');
    expect(line.columns[0]!.notes.length).toBe(0);
    expect(line.texts.some((t) => t.columnId === line.columns[0]!.id)).toBe(false);
    expectOk(validateNotebook(res.value));
  });

  it('отказы атомарны и не жгут id (№19): line-not-found / column-not-found / пустые списки', () => {
    const { nb, a, gen } = twoTabLines();
    const frag = fragmentOf(nb, a.id, [a.columns[1]!.id]);
    // Чужой вид строки: голая TextLine нормализуется в полосу (Т2а A1) —
    // расход tx-1 и tb-2; после него счётчик ровно 2.
    const foreign = must(insertLine(nb, createTextLine('Текст', gen), 2, gen));
    expectErr(replaceColumns(nb, 'tl-мёртвый', [a.columns[0]!.id], frag, gen), 'line-not-found');
    expectErr(
      replaceColumns(nb, foreign.lines[2]!.id, [a.columns[0]!.id], frag, gen),
      'line-not-found',
    );
    expectErr(replaceColumns(nb, a.id, ['c-мёртвый'], frag, gen), 'column-not-found');
    expectErr(replaceColumns(nb, a.id, [], frag, gen), 'invalid-notebook');
    expectErr(
      replaceColumns(nb, a.id, [a.columns[0]!.id], { columns: [], texts: [] }, gen),
      'invalid-notebook',
    );
    // Ни один отказ не вызвал gen (№19): foreign потратил tx-15/tb-16,
    // проба продолжает сквозную нумерацию ровно со следующего номера.
    const probe = createTabLine(1, gen);
    expect(probe.columns[0]!.id).toBe('c-17');
    expect(probe.id).toBe('tl-18');
    // Тетрадь не изменилась ни одним отказом: в nb по-прежнему две строки,
    // третья (полоса из foreign) живёт в отдельной иммутабельной копии.
    expect((nb.lines[0] as TabLine).columns.length).toBe(4);
    expect(nb.lines.length).toBe(2);
    expect(foreign.lines.length).toBe(3);
  });

  it('замена детерминирована (№14): одинаковые тетради с собственными gen дают одинаковый итог', () => {
    const left = twoTabLines();
    const right = twoTabLines();
    const fragL = fragmentOf(left.nb, left.a.id, [left.a.columns[1]!.id]);
    const fragR = fragmentOf(right.nb, right.a.id, [right.a.columns[1]!.id]);
    const first = replaceColumns(left.nb, left.a.id, [left.a.columns[2]!.id], fragL, left.gen);
    const second = replaceColumns(right.nb, right.a.id, [right.a.columns[2]!.id], fragR, right.gen);
    expectOk(first);
    expectOk(second);
    expect(first.value).toEqual(second.value);
    expect(JSON.stringify(first.value)).toBe(JSON.stringify(second.value));
  });

  it('буфер не мутируется вставкой: фрагмент остаётся с исходными id', () => {
    const { nb, a, gen } = twoTabLines();
    const frag = fragmentOf(nb, a.id, [a.columns[1]!.id]);
    const res = replaceColumns(nb, a.id, [a.columns[0]!.id], frag, gen);
    expectOk(res);
    // Входной фрагмент не тронут: колонка и тексты носят исходные id.
    expect(frag.columns[0]!.id).toBe(a.columns[1]!.id);
    expect(frag.texts.every((t) => t.columnId === a.columns[1]!.id)).toBe(true);
    expect(frag.texts.map((t) => t.text)).toEqual(['Бц2']);
  });
});

// ─── captureColumnsFragment: снимок диапазона для буфера (Т6, этап 7) ───────

describe('captureColumnsFragment (Т6: «Копировать»)', () => {
  /** Фикстура как у replaceColumns: 4 колонки, аккорд во второй, 3 текста. */
  function fixture(): {
    nb: Notebook;
    a: TabLine;
    gen: ReturnType<typeof createIdGenerator>;
  } {
    const gen = createIdGenerator();
    let nb = createNotebook('Снимок', gen);
    const a = createTabLine(4, gen);
    nb = must(insertLine(nb, a, 0, gen));
    nb = must(insertNote(nb, { lineId: a.id, columnId: a.columns[1]!.id, stringIndex: 0 }, 3, gen));
    nb = must(insertNote(nb, { lineId: a.id, columnId: a.columns[1]!.id, stringIndex: 1 }, 5, gen));
    nb = must(addColumnText(nb, a.id, a.columns[0]!.id, 'Бц1', gen));
    nb = must(addColumnText(nb, a.id, a.columns[1]!.id, 'Бц2', gen));
    nb = must(addColumnText(nb, a.id, a.columns[2]!.id, 'Бц3', gen));
    return { nb, a, gen };
  }

  it('снимок держит колонки в порядке источника и только их тексты; тетрадь не тронута', () => {
    const { nb, a } = fixture();
    // columnIds в «обратном» порядке — снимок всё равно в порядке строки.
    const res = captureColumnsFragment(nb, a.id, [a.columns[2]!.id, a.columns[1]!.id]);
    expectOk(res);
    // Источник — живая строка тетради (фикстурная ссылка устарела после нот).
    const source = nb.lines[0] as TabLine;
    expect(res.value.columns.map((c) => c.id)).toEqual([
      source.columns[1]!.id,
      source.columns[2]!.id,
    ]);
    // Ноты внутри снимка — те же ссылки исходных колонок (снимок, не клон).
    expect(res.value.columns[0]!.notes).toBe(source.columns[1]!.notes);
    // Тексты — только колонок диапазона; чужой текст первой колонки не попал.
    expect(res.value.texts.map((t) => t.text)).toEqual(['Бц2', 'Бц3']);
    // Чтение, не мутация: снимок носит те же ССЫЛКИ колонок и исходные id —
    // свежие id клонам выдаёт replaceColumns при вставке (№19).
    expect(res.value.columns[0]).toBe(source.columns[1]);
    expect(res.value.columns[1]).toBe(source.columns[2]);
  });

  it('колонка-черта попадает в снимок без нот и текстов (№18)', () => {
    const { nb, a } = fixture();
    const barred = must(setBarline(nb, a.id, a.columns[3]!.id));
    const res = captureColumnsFragment(barred, a.id, [a.columns[3]!.id]);
    expectOk(res);
    expect(res.value.columns[0]!.kind).toBe('barline');
    expect(res.value.columns[0]!.notes).toEqual([]);
    expect(res.value.texts).toEqual([]);
  });

  it('отказы: пустой список / нет строки / не таб-строка / нет колонки', () => {
    const { nb, a, gen } = fixture();
    const band = must(insertLine(nb, createTextLine('Текст', gen), 1, gen));
    expectErr(captureColumnsFragment(nb, a.id, []), 'invalid-notebook');
    expectErr(captureColumnsFragment(nb, 'tl-мёртвый', [a.columns[0]!.id]), 'line-not-found');
    expectErr(captureColumnsFragment(nb, band.lines[1]!.id, [a.columns[0]!.id]), 'line-not-found');
    expectErr(captureColumnsFragment(nb, a.id, ['c-мёртвый']), 'column-not-found');
    // Частичный диапазон с одной мёртвой колонкой — отказ всего снимка.
    expectErr(
      captureColumnsFragment(nb, a.id, [a.columns[0]!.id, 'c-мёртвый']),
      'column-not-found',
    );
  });
});

// ─── splitTabLineAtSystem: разрез таб-строки по системе (Т2б, вариант А) ────

const WIDTH = 43; // ёмкость floor(43 · 0.85) = 36 символов: такт (12) × 3 влезает, × 4 — нет

describe('splitTabLineAtSystem: разрез таб-строки по системе (Т2б, вариант А)', () => {
  /** Таб-строка из 9 тактов по 3 колонки (2 контентные + черта): шириной
   *  WIDTH = 43 (ёмкость 36 символов) переносится в 3 системы — такт =
   *  12 символов, 3 такта = 36 ≤ 36, 4 такта = 48 > 36 (№18: разрезы
   *  только после черт). */
  function measuredFixture(): {
    nb: Notebook;
    line: TabLine;
    gen: ReturnType<typeof createIdGenerator>;
  } {
    const gen = createIdGenerator();
    let nb = createNotebook('Такты', gen);
    const line = createTabLine(9 * 3, gen);
    nb = must(insertLine(nb, line, 0, gen));
    for (let measure = 0; measure < 9; measure += 1) {
      const barline = line.columns[measure * 3 + 2]!;
      nb = must(setBarline(nb, line.id, barline.id));
    }
    return { nb, line, gen };
  }

  it('разрез по системе 1: голова хранит id, хвост — свежая строка сразу за головой', () => {
    const { nb, line, gen } = measuredFixture();
    const res = splitTabLineAtSystem(nb, line.id, 1, WIDTH, gen);
    expectOk<Notebook>(res);
    const head = res.value.lines[0]! as TabLine;
    const tail = res.value.lines[1]! as TabLine;
    expect(res.value.lines).toHaveLength(2);
    expect(head.id).toBe(line.id);
    expect(tail.id).not.toBe(line.id);
    expect(head.id.startsWith('tl-')).toBe(true);
    expect(tail.id.startsWith('tl-')).toBe(true);
    // Голова = системы 0 (такты 0–2 = колонки 0..8), хвост = системы 1–2.
    expect(head.columns).toHaveLength(9);
    expect(tail.columns).toHaveLength(18);
    expect(head.columns.map((c) => c.id)).toEqual(line.columns.slice(0, 9).map((c) => c.id));
    expect(tail.columns.map((c) => c.id)).toEqual(line.columns.slice(9).map((c) => c.id));
  });

  it('обе части повторно переносятся в виденные системы (визуал = драг, №14)', () => {
    const { nb, line, gen } = measuredFixture();
    const res = must(splitTabLineAtSystem(nb, line.id, 1, WIDTH, gen));
    const head = res.lines[0]! as TabLine;
    const tail = res.lines[1]! as TabLine;
    expect(layoutTabLine(head, WIDTH).systems).toHaveLength(1);
    expect(layoutTabLine(tail, WIDTH).systems).toHaveLength(2);
  });

  it('тексты колонок едут со своими колонками (№24), строй копируется', () => {
    const { nb, line, gen } = measuredFixture();
    const targetColumn = line.columns[19]!; // контентная колонка такта 6 — в хвосте (системы 1–2)
    const withText = must(addColumnText(nb, line.id, targetColumn.id, 'ля', gen));
    const res = must(splitTabLineAtSystem(withText, line.id, 1, WIDTH, gen));
    const head = res.lines[0]! as TabLine;
    const tail = res.lines[1]! as TabLine;
    expect(head.texts).toHaveLength(0);
    expect(tail.texts).toHaveLength(1);
    expect(tail.texts[0]!.columnId).toBe(targetColumn.id);
    expect(tail.tuning).toEqual(line.tuning);
  });

  it('№18: разрез проходит по черте — последняя колонка головы и первая хвоста', () => {
    const { nb, line, gen } = measuredFixture();
    const res = must(splitTabLineAtSystem(nb, line.id, 2, WIDTH, gen));
    const head = res.lines[0]! as TabLine;
    const tail = res.lines[1]! as TabLine;
    expect(head.columns[head.columns.length - 1]!.kind).toBe('barline');
    expect(tail.columns[0]!.kind).toBe('content');
  });

  it('итог валиден (№34), исходная тетрадь не тронута, детерминизм (№14)', () => {
    const { nb, line, gen } = measuredFixture();
    expect(validateNotebook(nb).ok).toBe(true);
    const json = JSON.stringify(nb);
    const first = must(splitTabLineAtSystem(nb, line.id, 1, WIDTH, gen));
    expect(JSON.stringify(nb)).toBe(json);
    expect(validateNotebook(first).ok).toBe(true);
    const second = must(splitTabLineAtSystem(nb, line.id, 1, WIDTH, createIdGenerator()));
    // Идентичность с точностью до свежего id хвоста (№19: генератор явно).
    const aligned = {
      ...second,
      lines: second.lines.map((line2, i) =>
        i === 1 ? { ...line2, id: (first.lines[1]! as TabLine).id } : line2,
      ),
    };
    expect(JSON.stringify(aligned)).toBe(JSON.stringify(first));
  });

  it('id-дисциплина (№19): отказ не жжёт gen, успех — ровно один свежий id', () => {
    const { nb, line } = measuredFixture();
    let burned = 0;
    const countingGen: IdGenerator = (prefix) => {
      burned += 1;
      return `${prefix}${burned}`;
    };
    splitTabLineAtSystem(nb, line.id, 0, WIDTH, countingGen);
    splitTabLineAtSystem(nb, line.id, 3, WIDTH, countingGen);
    splitTabLineAtSystem(nb, line.id, 1.5, WIDTH, countingGen);
    splitTabLineAtSystem(nb, 'tl-мёртвый', 1, WIDTH, countingGen);
    splitTabLineAtSystem(nb, line.id, 1, 0, countingGen);
    expect(burned).toBe(0);
    const res = must(splitTabLineAtSystem(nb, line.id, 1, WIDTH, countingGen));
    expect(burned).toBe(1);
    expect((res.lines[1]! as TabLine).id).toBe('tl-1');
  });

  it('отказы: line-not-found / line-not-text / position-out-of-range / width', () => {
    const { nb, line, gen } = measuredFixture();
    const withBand = must(insertLine(nb, createTextLine('Текст', gen), 1, gen));
    const band = withBand.lines[1]! as TextBand; // полоса из одной строки (Т2а A1)
    expectErr(splitTabLineAtSystem(nb, 'tl-мёртвый', 1, WIDTH, gen), 'line-not-found');
    expectErr(splitTabLineAtSystem(withBand, band.id, 1, WIDTH, gen), 'line-not-found');
    expectErr(splitTabLineAtSystem(withBand, band.lines[0]!.id, 1, WIDTH, gen), 'line-not-found');
    expectErr(splitTabLineAtSystem(nb, line.id, 0, WIDTH, gen), 'position-out-of-range');
    expectErr(splitTabLineAtSystem(nb, line.id, 3, WIDTH, gen), 'position-out-of-range');
    expectErr(splitTabLineAtSystem(nb, line.id, -1, WIDTH, gen), 'position-out-of-range');
    expectErr(splitTabLineAtSystem(nb, line.id, 1.5, WIDTH, gen), 'position-out-of-range');
    expectErr(splitTabLineAtSystem(nb, line.id, 1, 0, gen), 'invalid-notebook');
    expectErr(splitTabLineAtSystem(nb, line.id, 1, 40.5, gen), 'invalid-notebook');
    // Односистемная строка резать нечего — тот же код отказа.
    const withSingle = must(insertLine(withBand, createTabLine(2, gen), 2, gen));
    const single = withSingle.lines[2]!;
    expectErr(splitTabLineAtSystem(withSingle, single.id, 1, WIDTH, gen), 'position-out-of-range');
  });
});
