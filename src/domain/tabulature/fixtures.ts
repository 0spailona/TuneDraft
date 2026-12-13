// Валидные фикстуры-тетради (этап 2): тест-данные для юнит-тестов модели
// и будущих фикстур layout-движка (этап 3). Строятся публичными фабриками
// и операциями модели (вставка строк — через insertLine, №36) — фикстура
// валидна по построению и проверяется validateNotebook в тестах (№34).
// Детерминированные id — общий генератор.

import type { ModelResult, Notebook } from './types';
import { DEFAULT_TUNING } from './types';
import { createIdGenerator } from './ids';
import type { IdGenerator } from './ids';
import {
  addColumnText,
  createNotebook,
  createTabLine,
  createTextBand,
  createTextLine,
  insertLine,
  insertNote,
  setBarline,
} from './model';

/**
 * Распаковка результата операции для фикстур: операции модели возвращают
 * ошибки значениями; фикстура по построению корректна, поэтому отказ —
 * это дефект самой фикстуры, и его видно сразу (throw в сборке тест-данных,
 * не в доменной логике — конвенция «ошибки значениями» не нарушается).
 */
function must<T>(result: ModelResult<T>): T {
  if (!result.ok) {
    throw new Error(`фикстура сломана: ${result.error.message}`);
  }
  return result.value;
}

/**
 * Пустая тетрадь: только корневые поля (version, id, name, albumId) и
 * пустая лента. Минимальный валидный агрегат.
 */
export function emptyNotebookFixture(): Notebook {
  return createNotebook('Пустая тетрадь', createIdGenerator());
}

/**
 * Демонстрационная тетрадь «Басовая разминка»: лента со всеми видами строк
 * и сущностей — до первой таб-строки, между и после таб-строк текст-строки
 * (№6); таб-строки с аккордами (несколько нот в колонке, №20), одиночными
 * нотами, тактовыми чертами (№18) и текстами колонок ≤ 3 (№6, №24).
 *
 * Схема ленты:
 *   текст-строка  «Разминка: 1-я позиция»      (до первой таб-строки, №6)
 *   таб-строка    A: | 0 3 5 | 0 3 5 + аккорд   (черта, ноты, черта, аккорд)
 *                 тексты колонок: под колонкой с аккордом (2 шт ≤ 3)
 *   текст-строка  «Переход на A»                (между таб-строками, №6)
 *   таб-строка    B: ноты + текст колонки
 *   текст-строка  «Проверь звучание»            (после последней таб-строки, №6)
 *
 * Генератор id (R6, №19): передаётся явно; App подставляет общий с экраном
 * редактора генератор — нумерация продолжается после фикстуры, вставки из
 * правки не коллидят с её id ((tx-33…), а не с tx-1…). По умолчанию
 * создаётся локальный — тесты с demoNotebookFixture() не меняются.
 */
export function demoNotebookFixture(gen: IdGenerator = createIdGenerator()): Notebook {
  let nb = createNotebook('Басовая разминка', gen);

  // Текст-строка до первой таб-строки (№6).
  nb = must(insertLine(nb, createTextLine('Разминка: 1-я позиция', gen), 0, gen));

  // Таб-строка A: 9 колонок — | 0 3 5 | 0 3 5 | + финальный аккорд.
  const lineA = createTabLine(9, gen);
  nb = must(insertLine(nb, lineA, 1, gen));
  const tabA = lineA.id;
  const colA = (i: number): string => lineA.columns[i].id;
  nb = must(setBarline(nb, tabA, colA(0)));
  const scale = [5, 3, 0, 5, 3, 0];
  for (let i = 0; i < scale.length; i++) {
    // Ноты на струне G (index 3) — ходы 0-3-5 по гамме E (№3).
    nb = must(
      insertNote(nb, { lineId: tabA, columnId: colA(i + 1), stringIndex: 3 }, scale[i], gen),
    );
  }
  nb = must(setBarline(nb, tabA, colA(7)));
  // Аккорд E1+A1 в последней колонке (№20: одновременно играемые ноты).
  nb = must(insertNote(nb, { lineId: tabA, columnId: colA(8), stringIndex: 0 }, 0, gen));
  nb = must(insertNote(nb, { lineId: tabA, columnId: colA(8), stringIndex: 1 }, 0, gen));
  // Тексты колонок под аккордом (№24): 2 из 3 допустимых.
  nb = must(addColumnText(nb, tabA, colA(8), 'E', gen));
  nb = must(addColumnText(nb, tabA, colA(8), 'тоника', gen));

  // Текст-строка между таб-строками (№6).
  nb = must(insertLine(nb, createTextLine('Переход на A', gen), nb.lines.length, gen));

  // Таб-строка B: ноты + текст колонки (максимальная связка без черты).
  const lineB = createTabLine(4, gen);
  nb = must(insertLine(nb, lineB, nb.lines.length, gen));
  const tabB = lineB.id;
  const colB = (i: number): string => lineB.columns[i].id;
  nb = must(insertNote(nb, { lineId: tabB, columnId: colB(0), stringIndex: 0 }, 7, gen));
  nb = must(insertNote(nb, { lineId: tabB, columnId: colB(1), stringIndex: 2 }, 7, gen));
  nb = must(addColumnText(nb, tabB, colB(0), 'сустейн', gen));

  // Текст-строка после последней таб-строки (№6).
  nb = must(insertLine(nb, createTextLine('Проверь звучание', gen), nb.lines.length, gen));

  return nb;
}

/**
 * Длинная тетрадь для приёмки этапа 6 (КАРТА, этап 6): 55 строк ленты с
 * жёстким чередованием «текст / таб» (№6) — документ ниже лимита GPU-текстуры
 * (8192 физ. px ≈ 65 строк при density 2.0), но заведомо длиннее экрана.
 * Таб-строки: 8 колонок, черты в колонках 0 и 4 (№18) — два такта; ноты в
 * первом такте (0-3-5 на струне G, №3) и в начале второго. Текст-строки
 * маркируют части. Приёмочные критерии КАРТЫ (плавный скролл окна №28,
 * drag строк обоих типов, корзина, «Удалить выбранное», позиционная вставка)
 * прогоняются по ней headless-сюитой
 * components/editor/__tests__/stage6-acceptance.test.ts (№34).
 */
export const LONG_DOCUMENT_ROW_COUNT = 55;
export const LONG_DOCUMENT_TAB_ROW_COUNT = 27;

export function longDocumentFixture(gen: IdGenerator = createIdGenerator()): Notebook {
  let nb = createNotebook('Длинная тетрадь', gen);
  for (let i = 0; i < LONG_DOCUMENT_ROW_COUNT; i++) {
    if (i % 2 === 0) {
      const part = Math.floor(i / 2) + 1;
      nb = must(insertLine(nb, createTextLine(`Часть ${part}`, gen), nb.lines.length, gen));
    } else {
      const tab = createTabLine(8, gen);
      nb = must(insertLine(nb, tab, nb.lines.length, gen));
      const col = (j: number): string => tab.columns[j].id;
      nb = must(setBarline(nb, tab.id, col(0)));
      nb = must(setBarline(nb, tab.id, col(4)));
      const frets = [0, 3, 5];
      for (let j = 0; j < frets.length; j++) {
        nb = must(
          insertNote(nb, { lineId: tab.id, columnId: col(j + 1), stringIndex: 3 }, frets[j], gen),
        );
      }
      nb = must(insertNote(nb, { lineId: tab.id, columnId: col(5), stringIndex: 3 }, 7, gen));
    }
  }
  return nb;
}

/**
 * Тетрадь с полосами текст-строк (Т2а, этап 7): все формы полос — полоса из
 * одной строки (вставка голой TextLine — insertLine нормализует её сам,
 * Т2а A1) и полоса из двух строк с длинами-долями (0..1). Таб-строка между
 * ними показывает смешанную ленту «таб | полосы» (№6). Валидна по
 * построению, проверяется validateNotebook в тестах (№34).
 *
 * Схема ленты:
 *   полоса (1 строка, без length — вся ширина)   «Интро»
 *   таб-строка   A: 4 колонки, нота на первой
 *   полоса (2 строки, длины 0.4 + 0.6)           «Левая» / «Правая»
 */
export function bandedNotebookFixture(gen: IdGenerator = createIdGenerator()): Notebook {
  let nb = createNotebook('Тетрадь с полосами', gen);

  // Полоса из одной строки: голая TextLine оборачивается при вставке (Т2а A1).
  nb = must(insertLine(nb, createTextLine('Интро', gen), 0, gen));

  // Таб-строка A: нота на первой колонке (строка живая, не пустая сетка).
  const tabA = createTabLine(4, gen);
  nb = must(insertLine(nb, tabA, nb.lines.length, gen));
  nb = must(
    insertNote(nb, { lineId: tabA.id, columnId: tabA.columns[0].id, stringIndex: 0 }, 0, gen),
  );

  // Полоса из двух строк с длинами-долями (Т2а §2): сумма меньше 1 —
  // упаковка свободная, пустота справа допустима.
  const band = createTextBand(
    [createTextLine('Левая', gen, 0.4), createTextLine('Правая', gen, 0.6)],
    gen,
  );
  nb = must(insertLine(nb, band, nb.lines.length, gen));

  return nb;
}

/**
 * Легаси-JSON тетради (Т2а A1): старый формат с голыми TextLine в ленте —
 * как его отдаст парсер до появления полос. Сознательно `unknown`: это
 * непроверенные данные чтения, тип хранимой формы им не присваивается —
 * путь в модель только через normalizeNotebook. Валидный по меркам старого
 * формата (прошел бы старую validateNotebook): таб-строка с одной пустой
 * контентной колонкой, текст-строки без length.
 */
export function legacyTextLinesNotebookJson(): unknown {
  return {
    version: 1,
    id: 'nb-legacy-1',
    name: 'Легаси-тетрадь',
    albumId: null,
    lines: [
      { kind: 'text', id: 'tx-1', text: 'Интро' },
      {
        kind: 'tab',
        id: 'tl-1',
        tuning: [...DEFAULT_TUNING],
        columns: [{ id: 'c-1', kind: 'content', notes: [] }],
        texts: [],
      },
      { kind: 'text', id: 'tx-2', text: 'Кода' },
    ],
  };
}

/**
 * Количество строк ленты легаси-фикстуры: две голые текст-строки + таб —
 * после нормализации полос столько же (по одной на голую строку), таб-строка
 * одна. Экспортировано для теста «чтение без перестановок» (Т2а A1).
 */
export const LEGACY_TEXT_LINE_COUNT = 2;
export const LEGACY_TAB_LINE_COUNT = 1;
