// Юнит-тесты чистых решений выделения строк ленты (Т2а S2): плоский порядок
// ленты и вид строки по id, накопление набора в порядке модели. Headless
// (№34): решения экрана — протестованные функции, не клей.

import type { Notebook, TabLine, TextBand } from '../../../domain/tabulature/types';
import { createIdGenerator } from '../../../domain/tabulature/ids';
import {
  createNotebook,
  createTabLine,
  createTextBand,
  createTextLine,
  insertLine,
} from '../../../domain/tabulature/model';
import {
  addLineToSelection,
  resolveLineMenuDeletion,
  ribbonLineIdsInModelOrder,
  ribbonLineKind,
  textLineTextById,
} from '../line-selection';
import type { Selection } from '../types';

/** Распаковка ok-результата доменной мутации (отказ = падение теста). */
function must<T>(result: { ok: boolean; value?: T; error?: unknown }): T {
  if (!result.ok) {
    throw new Error(`ожидали ok: ${JSON.stringify(result.error)}`);
  }
  return result.value as T;
}

/** Тетрадь «таб / полоса из двух текст-строк / таб»: члены полос адресуются. */
function fixture(): { notebook: Notebook; tabA: TabLine; band: TextBand; tabB: TabLine } {
  const gen = createIdGenerator();
  let nb = createNotebook('Тестовая', gen);
  const tabA = createTabLine(4, gen);
  const band = createTextBand([createTextLine('Припев', gen), createTextLine('2x', gen)], gen);
  const tabB = createTabLine(2, gen);
  nb = must(insertLine(nb, tabA, 0, gen));
  nb = must(insertLine(nb, band, 1, gen));
  nb = must(insertLine(nb, tabB, 2, gen));
  return { notebook: nb, tabA, band, tabB };
}

// ─── Порядок ленты и вид строки (№19, Т2а S4) ────────────────────────────────

describe('ribbonLineIdsInModelOrder / ribbonLineKind (Т2а S2)', () => {
  it('плоский порядок ленты: таб-строки и члены полос по порядку модели (№19)', () => {
    const f = fixture();
    expect(ribbonLineIdsInModelOrder(f.notebook)).toEqual([
      f.tabA.id,
      f.band.lines[0].id,
      f.band.lines[1].id,
      f.tabB.id,
    ]);
  });

  it('ribbonLineKind: таб-строка, строка полосы, неизвестный id', () => {
    const f = fixture();
    expect(ribbonLineKind(f.notebook, f.tabA.id)).toBe('tab');
    expect(ribbonLineKind(f.notebook, f.band.lines[1].id)).toBe('text');
    expect(ribbonLineKind(f.notebook, 'ghost-line')).toBeNull();
  });
});

// ─── Накопление выделения (Т2а S2) ──────────────────────────────────────────

describe('addLineToSelection: накопление в порядке модели (Т2а S2)', () => {
  it('из null — набор из одной строки; чужое выделение набор вытесняет', () => {
    const f = fixture();
    expect(addLineToSelection(f.notebook, null, f.tabA.id)).toEqual({
      kind: 'lines',
      lineIds: [f.tabA.id],
    });
    const displaced = addLineToSelection(
      f.notebook,
      { kind: 'column-range', lineId: f.tabA.id, columnIds: [f.tabA.columns[0].id] },
      f.tabB.id,
    );
    expect(displaced).toEqual({ kind: 'lines', lineIds: [f.tabB.id] });
  });

  it('накопление сортирует в порядок модели: порядок лонг-тапов не важен', () => {
    const f = fixture();
    const s1 = addLineToSelection(f.notebook, null, f.tabB.id);
    if (s1 === null || s1.kind !== 'lines') {
      throw new Error('тест сломан: набор из одной строки не собрался');
    }
    // Нижняя строка выделена первой — порядок модели ставит её последней.
    const s2 = addLineToSelection(f.notebook, s1, f.tabA.id);
    expect(s2).toEqual({ kind: 'lines', lineIds: [f.tabA.id, f.tabB.id] });
    if (s2 === null || s2.kind !== 'lines') {
      throw new Error('тест сломан: накопление вернуло не набор');
    }
    // Член полосы встаёт между таб-строками.
    const s3 = addLineToSelection(f.notebook, s2, f.band.lines[0].id);
    expect(s3).toEqual({
      kind: 'lines',
      lineIds: [f.tabA.id, f.band.lines[0].id, f.tabB.id],
    });
  });

  it('повторное добавление выделенной строки — та же ссылка (no-op по построению)', () => {
    const f = fixture();
    const selection: Selection = { kind: 'lines', lineIds: [f.tabA.id, f.tabB.id] };
    expect(addLineToSelection(f.notebook, selection, f.tabA.id)).toBe(selection);
  });

  it('id вне тетради: выделение не растёт (без неизвестного id, null остаётся null)', () => {
    const f = fixture();
    const selection: Selection = { kind: 'lines', lineIds: [f.tabA.id] };
    // Идентичность ссылки не обещана на пути «фильтрация + сортировка» —
    // гарантируется семантика: набор без ghost, порядок модели сохранён.
    expect(addLineToSelection(f.notebook, selection, 'ghost-line')).toEqual(selection);
    expect(addLineToSelection(f.notebook, null, 'ghost-line')).toBeNull();
  });

  it('самозалечивание: исчезнувшие члены старого набора отбрасываются', () => {
    const f = fixture();
    const stale: Selection = { kind: 'lines', lineIds: ['ghost-line', f.tabA.id] };
    expect(addLineToSelection(f.notebook, stale, f.tabB.id)).toEqual({
      kind: 'lines',
      lineIds: [f.tabA.id, f.tabB.id],
    });
  });
});

// ─── Цели удаления пункта меню строки (Т2а S3) ───────────────────────────────

describe('resolveLineMenuDeletion: «Удалить строку» / «Удалить строки (N)» (Т2а S3)', () => {
  it('«Удалить строку» — одиночный набор из id строки-владельца рамки', () => {
    const f = fixture();
    // Таб-система: поведение прежнего delete-line.
    expect(resolveLineMenuDeletion('delete', f.tabA.id, null)).toEqual([f.tabA.id]);
    // Член полосы: уйдёт с выжившим соседом — целится именно в строку.
    expect(resolveLineMenuDeletion('delete', f.band.lines[0].id, null)).toEqual([
      f.band.lines[0].id,
    ]);
  });

  it('«Удалить строки (N)» — весь набор мульти-выделения в порядке модели', () => {
    const f = fixture();
    const selection: Selection = {
      kind: 'lines',
      lineIds: [f.tabA.id, f.band.lines[0].id, f.tabB.id],
    };
    expect(resolveLineMenuDeletion('delete-selected', f.band.lines[1].id, selection)).toEqual(
      selection.lineIds,
    );
  });

  it('прочие пункты меню (split/merge/edit-text/select) удалением не служат — null', () => {
    const f = fixture();
    const selection: Selection = { kind: 'lines', lineIds: [f.tabA.id, f.tabB.id] };
    expect(resolveLineMenuDeletion('split', f.band.lines[0].id, selection)).toBeNull();
    expect(resolveLineMenuDeletion('merge', f.band.lines[0].id, selection)).toBeNull();
    expect(resolveLineMenuDeletion('edit-text', f.band.lines[0].id, selection)).toBeNull();
    expect(resolveLineMenuDeletion('select', f.tabA.id, selection)).toBeNull();
  });

  it('«Удалить строки (N)» без набора строк — null (клей экрана не выдумывает цели)', () => {
    const f = fixture();
    // Меню мульти-выделения не открывается без набора, но резолвер страхует:
    // чужое выделение (column) и отсутствие выделения — не цели удаления.
    const column: Selection = {
      kind: 'column',
      lineId: f.tabA.id,
      columnId: f.tabA.columns[0].id,
    };
    expect(resolveLineMenuDeletion('delete-selected', f.tabA.id, null)).toBeNull();
    expect(resolveLineMenuDeletion('delete-selected', f.tabA.id, column)).toBeNull();
  });
});

// ─── textLineTextById: начальное значение модалки правки (Т2а S8) ───────────

describe('textLineTextById: текст текст-строки по id (Т2а S8)', () => {
  it('текст члена полосы находится; каждый член — свой текст', () => {
    const f = fixture();
    expect(textLineTextById(f.notebook, f.band.lines[0].id)).toBe('Припев');
    expect(textLineTextById(f.notebook, f.band.lines[1].id)).toBe('2x');
  });

  it('чужие id — null: таб-строки, полосы и несуществующего', () => {
    const f = fixture();
    expect(textLineTextById(f.notebook, f.tabA.id)).toBeNull();
    expect(textLineTextById(f.notebook, f.band.id)).toBeNull();
    expect(textLineTextById(f.notebook, 'tx-ghost')).toBeNull();
  });
});
