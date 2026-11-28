// Юнит-тесты модели тетради (этап 2, №34): сводка валидации из
// docs/specs/domains/tabulature/notebook-model.md — «intended contract
// of stage-2 model unit tests». Конвенции: ошибки — значения (не throw),
// id стабильны и уникальны (№19), мутации иммутабельны.

import type { Column, ModelErrorCode, ModelResult, Notebook, RibbonLine, TabLine } from '../types';
import { DEFAULT_DURATION, FORMAT_VERSION, MAX_COLUMN_TEXTS } from '../types';
import { createIdGenerator } from '../ids';
import {
  addColumnText,
  clearBarline,
  clearColumn,
  createNotebook,
  createTabLine,
  createTextLine,
  deleteColumn,
  deleteLine,
  editColumnText,
  editNoteFret,
  insertColumn,
  insertLine,
  insertNote,
  moveLine,
  removeColumnText,
  removeNote,
  setBarline,
  validateNotebook,
} from '../model';
import { demoNotebookFixture, emptyNotebookFixture } from '../fixtures';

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
  nb = must(insertLine(nb, line, 0));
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
    // Лента: текст | таб | текст | таб | текст — текст-строки до, между и после (№6).
    const kinds = nb.lines.map((l) => l.kind);
    expect(kinds).toEqual(['text', 'tab', 'text', 'tab', 'text']);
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
    const a = createTextLine('до', gen);
    const b = createTextLine('после', gen);
    let nb = createNotebook('Лента', gen);
    nb = must(insertLine(nb, a, 0));
    nb = must(insertLine(nb, b, 1));
    const mid = createTabLine(4, gen);
    const res = insertLine(nb, mid, 1);
    expectOk(res);
    expect(res.value.lines.map((l) => l.id)).toEqual([a.id, mid.id, b.id]);
    expectOk(validateNotebook(res.value));
  });

  it('вставляет текст-строку в конец ленты (позиция lines.length)', () => {
    const gen = createIdGenerator();
    const a = createTextLine('первая', gen);
    let nb = createNotebook('Лента', gen);
    nb = must(insertLine(nb, a, 0));
    const last = createTextLine('последняя', gen);
    const res = insertLine(nb, last, nb.lines.length);
    expectOk(res);
    expect(res.value.lines.map((l) => l.id)).toEqual([a.id, last.id]);
    expectOk(validateNotebook(res.value));
  });

  it('вставляет текст-строку перед первой таб-строкой (позиция 0)', () => {
    const { nb, line } = baseNotebook();
    const first = createTextLine('в начало', createIdGenerator());
    const res = insertLine(nb, first, 0);
    expectOk(res);
    expect(res.value.lines.map((l) => l.id)).toEqual([first.id, line.id]);
  });

  it('иммутабельность: исходная тетрадь не меняется, вставленная строка — та же ссылка', () => {
    const { nb, line } = baseNotebook();
    const before = JSON.stringify(nb);
    const added = createTextLine('новая', createIdGenerator());
    const res = insertLine(nb, added, 1);
    expectOk(res);
    expect(JSON.stringify(nb)).toBe(before);
    expect(res.value.lines[1]).toBe(added);
    // Соседние строки — те же ссылки: копируется только массив ленты.
    expect(res.value.lines[0]).toBe(line);
  });

  it('позиция вне диапазона — отказ position-out-of-range (№36)', () => {
    const { nb } = baseNotebook();
    const gen = createIdGenerator();
    for (const bad of [-1, 2, 100, 0.5, NaN]) {
      expectErr(insertLine(nb, createTextLine('x', gen), bad), 'position-out-of-range');
    }
  });

  it('строка не объект или неизвестного вида — отказ invalid-notebook (№6)', () => {
    const { nb } = baseNotebook();
    // Моделируем битый ввод: не объект, не строка ленты, чужой kind (№6).
    const aliens: readonly unknown[] = [
      null,
      'текст-строка',
      { id: 'x', kind: 'chord' }, // не tab и не text (№6)
      { id: 'y' }, // kind отсутствует
    ];
    for (const alien of aliens) {
      expectErr(insertLine(nb, alien as RibbonLine, 0), 'invalid-notebook');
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
    nb = must(insertLine(nb, createTextLine('Новая строка 1', gen), nb.lines.length));
    nb = must(insertLine(nb, createTextLine('Новая строка 2', gen), nb.lines.length));
    expect(validateNotebook(nb).ok).toBe(true);
    // Нумерация продолжилась после фикстуры (фикстура потребила 32 вызова).
    const last = nb.lines[nb.lines.length - 1];
    expect(last?.id).toBe('tx-34');
  });
});

// ─── Повторная вставка той же ссылки (21.2а ревью ST-5) ────────────────────

describe('insertLine: повторная вставка той же ссылки (21.2а ревью ST-5)', () => {
  it('дубль id — отказ line-id-duplicate', () => {
    const { nb, line } = baseNotebook();
    const result = insertLine(nb, line, nb.lines.length);
    expectErr(result, 'line-id-duplicate');
  });

  it('та же ссылка на другую позицию тоже отклоняется — id уже в ленте', () => {
    const gen = createIdGenerator();
    let nb = createNotebook('Дубль', gen);
    const a = createTextLine('га', gen);
    nb = must(insertLine(nb, a, 0));
    const b = createTextLine('ра', gen);
    nb = must(insertLine(nb, b, 1));
    expectErr(insertLine(nb, a, 0), 'line-id-duplicate');
  });

  it('легитимная повторная вставка новой строки после отката — ok', () => {
    const gen = createIdGenerator();
    const rollback = createNotebook('Дубль', gen);
    const fresh = createTextLine('ра', gen);
    const restored = must(insertLine(rollback, fresh, 0));
    expect(restored.lines).toHaveLength(1);
    expect(restored.lines[0].id).toBe(fresh.id);
  });
});

// ─── Удаление строк ленты (№36) ────────────────────────────────────────────

describe('deleteLine: удаление строк ленты (№36)', () => {
  /** Лента [текст, таб, текст]: таб-строка с нотой и текстом колонки (№19). */
  function ribbon(): { nb: Notebook; before: RibbonLine; tab: TabLine; after: RibbonLine } {
    const gen = createIdGenerator();
    let nb = createNotebook('Лента', gen);
    nb = must(insertLine(nb, createTextLine('до', gen), 0));
    nb = must(insertLine(nb, createTabLine(4, gen), 1));
    nb = must(insertLine(nb, createTextLine('после', gen), 2));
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
    // Текст-строки не задеты (№6) — те же ссылки.
    const textsBefore = nb.lines.filter((l) => l.kind === 'text');
    const textsAfter = res.value.lines.filter((l) => l.kind === 'text');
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

// ─── Перемещение строк ленты (№36) ─────────────────────────────────────────

describe('moveLine: перестановка строк ленты (№36)', () => {
  /** Лента [a, b, c] из трёх текст-строк. */
  function abc(): { nb: Notebook; a: RibbonLine; b: RibbonLine; c: RibbonLine } {
    const gen = createIdGenerator();
    let nb = createNotebook('Лента', gen);
    nb = must(insertLine(nb, createTextLine('a', gen), 0));
    nb = must(insertLine(nb, createTextLine('b', gen), 1));
    nb = must(insertLine(nb, createTextLine('c', gen), 2));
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
    nb = must(insertLine(nb, createTextLine('вверх', gen), 0));
    nb = must(insertLine(nb, createTabLine(2, gen), 1));
    nb = must(insertLine(nb, createTextLine('вниз', gen), 2));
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
