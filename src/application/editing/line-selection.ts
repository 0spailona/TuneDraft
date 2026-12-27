// Чистые решения выделения строк ленты (Т2а, этап 7, шаг S2): накопление
// набора пунктом «Выделить» меню строки. Спека:
// docs/ПЛАН-Т2А-РАЗДЕЛЕНИЕ-ТЕКСТ-СТРОКИ-ЭТАП-7.md (§2, §3 — правка автора
// 2026-12-05: лонг-тап всегда открывает меню, накопление — только «Выделить»).
// Слой Application (R2): структурные входы — модель тетради и текущее
// выделение, rendering не импортируется (R3); решения — протестованные
// чистые функции, а не клей экрана (тот же приём, что resolveDeletionIntent, №36).

import type { EntityId, Notebook } from '../../domain/tabulature/types';
import type { Selection } from './types';

/**
 * Плоский порядок строк ленты (№19): таб-строка даёт свой id, текст-полоса —
 * id строк-членов по порядку полосы (временная адаптация Т2а S4). Порядок
 * модели задаёт канонический порядок lineIds выделения — как columnIds
 * у column-range (№36): накопление не зависит от порядка лонг-тапов.
 */
export function ribbonLineIdsInModelOrder(notebook: Notebook): EntityId[] {
  return notebook.lines.flatMap((line) =>
    line.kind === 'text-band' ? line.lines.map((member) => member.id) : [line.id],
  );
}

/**
 * Вид строки ленты по id (Т2а): 'tab' — таб-строка, 'text' — строка
 * текст-полосы, null — id не разрешается в тетради. Экрану нужен для состава
 * мульти-меню («Объединить строки» — только когда выделены все текстовые,
 * Т2а §2), контроллеру — для санитизации набора (жива ли строка).
 */
export function ribbonLineKind(notebook: Notebook, lineId: EntityId): 'tab' | 'text' | null {
  for (const line of notebook.lines) {
    if (line.kind === 'tab') {
      if (line.id === lineId) {
        return 'tab';
      }
      continue;
    }
    if (line.lines.some((member) => member.id === lineId)) {
      return 'text';
    }
  }
  return null;
}

/**
 * Добавить строку в выделение строк (Т2а S2, «накопление»): пункт «Выделить»
 * меню строки (лонг-тап по рамке всегда открывает меню — правка автора
 * 2026-12-05). Члены — в порядке модели; повторное добавление
 * выделенной строки и id вне тетради выделение не меняют (та же ссылка —
 * no-op по построению). Чужое выделение (cell/column/column-range) набор
 * вытесняет: одно выделение за раз (union Selection).
 *
 * Идущие из старого набора исчезнувшие id отбрасываются той же сортировкой —
 * набор самозалечивается, до санитизации конвейера дело доходит не всегда
 * (set-selection — действие экрана, не мутация конвейера).
 */
export function addLineToSelection(
  notebook: Notebook,
  selection: Selection | null,
  lineId: EntityId,
): Selection | null {
  if (selection !== null && selection.kind === 'lines' && selection.lineIds.includes(lineId)) {
    return selection;
  }
  const order = ribbonLineIdsInModelOrder(notebook);
  const merged =
    selection !== null && selection.kind === 'lines' ? [...selection.lineIds, lineId] : [lineId];
  const lineIds = merged
    .map((id, insertIndex) => ({ id, index: order.indexOf(id), insertIndex }))
    .filter((entry) => entry.index !== -1)
    .sort((a, b) => a.index - b.index || a.insertIndex - b.insertIndex)
    .map((entry) => entry.id);
  if (lineIds.length === 0) {
    // Накопление невозможно (id вне тетради и старых живых нет): сохранить
    // прежнее выделение как есть. Путь недостижим из UI — id приходит из
    // hit-теста рамок плана, построенного из той же модели (№14).
    return selection;
  }
  return { kind: 'lines', lineIds };
}

/**
 * Текст текст-строки по id члена полосы (Т2а S8): начальное значение
 * модалки правки («Редактировать текст» — модалка с текущим текстом).
 * null — id не разрешается в текст-строку (чужой id или не член полосы).
 * Чистое чтение модели — экрану решать нечего (тот же приём, что
 * ribbonLineKind).
 */
export function textLineTextById(notebook: Notebook, lineId: EntityId): string | null {
  for (const line of notebook.lines) {
    if (line.kind !== 'text-band') {
      continue;
    }
    const member = line.lines.find((m) => m.id === lineId);
    if (member !== undefined) {
      return member.text;
    }
  }
  return null;
}

/**
 * Цели удаления пункта меню строки (Т2а S3): «Удалить строку» — одиночный
 * набор из id строки-владельца рамки (у таб-системы поведение прежнего
 * delete-line, у текст-строки — удаление члена полосы, сосед выживает),
 * «Удалить строки (N)» — весь набор мульти-выделения в порядке модели.
 * Иные пункты меню (S5/S6/S8: разделение/объединение/правка) удалением
 * не служат — null: экран молча закрывает меню. Чистое решение — протестованная
 * функция, экран — клей (тот же приём, что resolveDeletionIntent, №36).
 */
export function resolveLineMenuDeletion(
  itemId: string,
  frameLineId: EntityId,
  selection: Selection | null,
): readonly EntityId[] | null {
  if (itemId === 'delete') {
    return [frameLineId];
  }
  if (itemId === 'delete-selected' && selection !== null && selection.kind === 'lines') {
    return selection.lineIds;
  }
  return null;
}
