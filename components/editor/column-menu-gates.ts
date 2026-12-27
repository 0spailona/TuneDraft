// Гейты меню колонки по типу выделения (Т5, ТЗ-ДИЗАЙН-ПРАВКИ-ЭТАП-7 §Т5):
// чистые решения «какое меню показывать» — отдельно от разметки ColumnMenu,
// чтобы гонять их юнит-тестами headless (сама панель тянет react-native —
// в jest её не рендерим, конвенция components/editor/__tests__). Entry-
// уровень (R4): типы выделения и буфера берёт у Application, решения держит
// при себе — клей экрана вызывает готовые функции, своей логики не добавляя.

import type { EditorClipboard, Selection } from '../../src/application/editing/types';

/** Режим меню колонки (Т5): 'point' — одна колонка, 'range' — диапазон 2+. */
export type ColumnMenuMode = 'point' | 'range';

/**
 * Режим меню по выделению (Т5): диапазон из 2+ колонок — режимное меню
 * «Удалить»/«Копировать»/«Заменить» (точечные действия действуют только на
 * колонку-якорь — с диапазоном они вводили в заблуждение: «текст вставился
 * только к первому», «выделенных стало 2»). Точечное выделение, диапазон
 * из одной колонки (drag только что начался и расширяется на лету) и
 * отсутствие выделения — прежнее точечное меню без изменений.
 */
export function resolveColumnMenuMode(selection: Selection | null): ColumnMenuMode {
  return selection !== null && selection.kind === 'column-range' && selection.columnIds.length >= 2
    ? 'range'
    : 'point';
}

/**
 * Гейт «Заменить» (ТЗ-7 §Т6, тип-гейтинг): меню колонки адресует таб-строку,
 * поэтому совместимый буфер — только вид 'tab'; пустой буфер (до первого
 * «Копировать») и текст-фрагмент кнопку скрывают. Кладёт буфер интент
 * copy-columns (З3); тот же гейт дублирует контроллер — отказ
 * clipboard-type-mismatch до мутации.
 */
export function columnMenuShowsReplace(clipboard: EditorClipboard): boolean {
  return clipboard !== null && clipboard.kind === 'tab';
}
