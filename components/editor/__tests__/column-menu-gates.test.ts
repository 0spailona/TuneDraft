// Юнит-тесты гейтов меню колонки (Т5, ТЗ-ДИЗАЙН-ПРАВКИ-ЭТАП-7 §Т5): меню
// по типу выделения — диапазон из 2+ колонок получает режимное меню
// («Удалить»/«Копировать»/«Заменить»), точечное выделение и диапазон из
// одной колонки — прежнее точечное меню. «Заменить» гейтится совместимым
// буфером (ТЗ-7 §Т6, тип-гейтинг). Решения — чистые функции
// column-menu-gates.ts, поэтому сюита headless: react-native не импортируется
// (конвенция components/editor/__tests__ — см. haptics.test.ts).

import type { EditorClipboard, Selection } from '../../../src/application/editing/types';
import { columnMenuShowsReplace, resolveColumnMenuMode } from '../column-menu-gates';

/** Выделения-фикстуры всех видов (№5, №35, №36, Т2а). */
function selectionOf(kind: 'cell' | 'column' | 'column-range' | 'lines'): Selection {
  switch (kind) {
    case 'cell':
      return { kind: 'cell', lineId: 'l1', columnId: 'c1', stringIndex: 0 };
    case 'column':
      return { kind: 'column', lineId: 'l1', columnId: 'c1' };
    case 'column-range':
      return { kind: 'column-range', lineId: 'l1', columnIds: ['c1', 'c2'] };
    case 'lines':
      return { kind: 'lines', lineIds: ['l1'] };
  }
}

describe('resolveColumnMenuMode — режим меню по выделению (Т5)', () => {
  it('диапазон из 2+ колонок — режимное меню (range)', () => {
    expect(resolveColumnMenuMode(selectionOf('column-range'))).toBe('range');
    expect(
      resolveColumnMenuMode({
        kind: 'column-range',
        lineId: 'l1',
        columnIds: ['c1', 'c2', 'c3'],
      }),
    ).toBe('range');
  });

  it('диапазон из одной колонки (drag только начался) — прежнее точечное меню', () => {
    expect(
      resolveColumnMenuMode({
        kind: 'column-range',
        lineId: 'l1',
        columnIds: ['c1'],
      }),
    ).toBe('point');
  });

  it('точечные выделения и пустое — точечное меню (без изменений)', () => {
    expect(resolveColumnMenuMode(null)).toBe('point');
    expect(resolveColumnMenuMode(selectionOf('cell'))).toBe('point');
    expect(resolveColumnMenuMode(selectionOf('column'))).toBe('point');
    expect(resolveColumnMenuMode(selectionOf('lines'))).toBe('point');
  });
});

describe('columnMenuShowsReplace — гейт «Заменить» по буферу (ТЗ-7 §Т6)', () => {
  it('пустой буфер (до первого «Копировать») — кнопка скрыта', () => {
    expect(columnMenuShowsReplace(null)).toBe(false);
  });

  it('текст-фрагмент несовместим с меню колонки — кнопка скрыта (тип-гейтинг)', () => {
    const textClipboard: EditorClipboard = { kind: 'text', text: 'вступление' };
    expect(columnMenuShowsReplace(textClipboard)).toBe(false);
  });

  it('таб-фрагмент совместим — кнопка видна', () => {
    const tabClipboard: EditorClipboard = { kind: 'tab', columns: [], texts: [] };
    expect(columnMenuShowsReplace(tabClipboard)).toBe(true);
  });
});
