// Типы контроллера редактора (этапы 5–6) — первый код слоя Application.
// Спеки: docs/specs/domains/editing/README.md (конвейер мутаций, №26),
// cell-and-column-menus.md (№21, №35), lines-and-gestures.md (№36, №25,
// №37, №40), docs/specs/architecture/data-flow.md (пятистадийный конвейер).
// Слой Application (R2): импортирует только Domain; карман автосохранения
// (№26, Infrastructure) достижим исключительно через объявленный здесь
// интерфейс PocketWriter — реализацию вводят на Entry-уровне (R3).

import type { EntityId, ModelErrorCode, Notebook } from '../../domain/tabulature/types';
import type { EditorHistory } from './history';

// ─── Режим и выделение (№40, №5, №35) ───────────────────────────────────────

/** Режим редактора (№40): 'read' — чтение, 'edit' — правка. */
export type EditMode = 'read' | 'edit';

/** Выделенная ячейка: пересечение струны и колонки таб-строки (№5, №20). */
export interface CellSelection {
  readonly kind: 'cell';
  readonly lineId: EntityId;
  readonly columnId: EntityId;
  readonly stringIndex: number;
}

/** Выделенная колонка (№35): тап по шапке колонки открывает меню колонки. */
export interface ColumnSelection {
  readonly kind: 'column';
  readonly lineId: EntityId;
  readonly columnId: EntityId;
}

/**
 * Выделенный диапазон колонок таб-строки (№36, путь 2): тап по колонке —
 * якорь, drag вдоль строки расширяет выделение «как в тексте». columnIds —
 * колонки диапазона в порядке модели (от левой границы к правой), собирает
 * их экран по hit-тесту; для текст-строк выделение не применяется (№36).
 * Диапазон на конвейере не живёт сам по себе: undo/redo и чужие мутации
 * санитизируют его поточечно (все колонки обязаны резолвиться).
 */
export interface ColumnRangeSelection {
  readonly kind: 'column-range';
  readonly lineId: EntityId;
  readonly columnIds: readonly EntityId[];
}

/**
 * Выделенный набор строк ленты (Т2а, этап 7, шаг S2): лонг-тапы по рамкам
 * контейнеров накапливают строки; lineIds — в порядке модели (по образцу
 * column-range). Члены набора — таб-строки и строки текст-полос. Undo/redo
 * и чужие мутации санитизируют набор поточечно: исчезнувшие строки
 * отбрасываются, живые остаются (отличие от column-range: набор —
 * независимые члены, а не один связный диапазон).
 */
export interface LinesSelection {
  readonly kind: 'lines';
  readonly lineIds: readonly EntityId[];
}

/** Выделение — ячейка, колонка, диапазон колонок или набор строк (№5, №35, №36, Т2а). */
export type Selection = CellSelection | ColumnSelection | ColumnRangeSelection | LinesSelection;

// ─── Интенты: операции этапов 5–6 + undo/redo тулбара (№37) ─────────────────

/**
 * Намерение пользователя — транспортно-нейтральный вход конвейера
 * (data-flow.md: это уже результат стадии 2 PARSE & VALIDATE, выполненной
 * вызывающей стороной — hit-test тапа, панель ладов, меню). Цели операций
 * заданы явными id (R6): контроллер не читает «текущее выделение» —
 * выделение живёт в состоянии для UI, а не в разрешении операций.
 */
export type EditorIntent =
  | {
      /** Вставить ноту в пустую ячейку: свежий id, лад 0–24 (№21, №3, №4). */
      readonly type: 'insert-note';
      readonly lineId: EntityId;
      readonly columnId: EntityId;
      readonly stringIndex: number;
      readonly fret: number;
    }
  | {
      /** Правка лада существующей ноты — id ноты сохраняется (№21). */
      readonly type: 'edit-note';
      readonly lineId: EntityId;
      readonly columnId: EntityId;
      readonly stringIndex: number;
      readonly fret: number;
    }
  | {
      /** Удалить ноту: ячейка очищается и остаётся паузой (№21, №20). */
      readonly type: 'delete-note';
      readonly lineId: EntityId;
      readonly columnId: EntityId;
      readonly stringIndex: number;
    }
  | {
      /** Черта: колонка без нот и текстов, иначе отказ (№18). */
      readonly type: 'set-barline';
      readonly lineId: EntityId;
      readonly columnId: EntityId;
    }
  | {
      /** Вставить пустую колонку слева/справа от целевой (№35). */
      readonly type: 'insert-column';
      readonly lineId: EntityId;
      readonly columnId: EntityId;
      readonly side: 'left' | 'right';
    }
  | {
      /** Очистить колонку: ноты и тексты уходят, колонка остаётся (№35). */
      readonly type: 'clear-column';
      readonly lineId: EntityId;
      readonly columnId: EntityId;
    }
  | {
      /** Удалить колонку целиком, каскад текстов (№19, №35). */
      readonly type: 'delete-column';
      readonly lineId: EntityId;
      readonly columnId: EntityId;
    }
  | {
      /** Добавить текст колонке: максимум 3, четвёртый — отказ (№6, №35). */
      readonly type: 'add-column-text';
      readonly lineId: EntityId;
      readonly columnId: EntityId;
      readonly text: string;
    }
  | {
      /** Править текст колонки — id текста сохраняется (№27, №35). */
      readonly type: 'edit-column-text';
      readonly lineId: EntityId;
      readonly textId: EntityId;
      readonly text: string;
    }
  | {
      /**
       * Вставить таб-строку (№36): position — 0..lines.length; columnCount —
       * ёмкость строки, её считает вызывающая сторона (layout/экран).
       * Контракт columnCount: целое ≥ 0 — нецелое и отрицательное контроллер
       * отклоняет с invalid-notebook до генерации id (2-й тур ревью ST-5,
       * находка 5).
       */
      readonly type: 'insert-tab-line';
      readonly position: number;
      readonly columnCount: number;
    }
  | {
      /** Вставить текст-строку (№36: кнопка «+» или лонг-тап пустого места). */
      readonly type: 'insert-text-line';
      readonly position: number;
      readonly text: string;
    }
  | {
      /**
       * Править текст текст-строки (Т2а S8: «Редактировать текст» в меню
       * строки): id строки сохраняется, доля ширины (length) не трогается.
       * Цель — id ЧЛЕНА полосы (рамка контейнера носит id строки, Т2а S4).
       * Контракт непустоты после trim валидирует домен ('empty-text');
       * модалка №27 отдаёт уже trimmed-текст. Отказ не пишет историю,
       * текст без изменений — no-op без шага истории (ADR-0007, решение 3).
       */
      readonly type: 'edit-text-line';
      readonly lineId: EntityId;
      readonly text: string;
    }
  | {
      /**
       * Переместить строку ленты (№36: drop drag'а): один жест = ровно один
       * moveLine. toPosition — целевой индекс по ленте после удаления строки
       * (0 — самый верх, lines.length - 1 — низ); контракты позиции и id
       * валидирует модель (position-out-of-range / line-not-found).
       */
      readonly type: 'move-line';
      readonly lineId: EntityId;
      readonly toPosition: number;
    }
  | {
      /**
       * Удалить строку ленты целиком (№36: drop в корзину и «вся строка»
       * в «Удалить выбранное»): deleteLine уносит таб-строку вместе с
       * колонками, каскад колонок (№19) — их ноты и тексты.
       */
      readonly type: 'delete-line';
      readonly lineId: EntityId;
    }
  | {
      /**
       * «Удалить выбранное» — выделенные колонки таб-строки (такт, №36):
       * последовательность каскадных удалений колонок (№19), атомарная —
       * первый отказ останавливает всё, частичное удаление не возвращается;
       * на конвейере это одна мутация: ровно один undo-шаг (№25) и один
       * эффект кармана (№26). Цели заданы явными id (R6) — вызывающая
       * сторона резолвит такт по барьерам-чертам.
       */
      readonly type: 'delete-selected-columns';
      readonly lineId: EntityId;
      readonly columnIds: readonly EntityId[];
    }
  | {
      /**
       * Удалить строки ленты набором (Т2а S3): «Удалить строку» меню строки —
       * одиночный набор из id строки-владельца рамки, «Удалить строки (N)»
       * мульти-выделения — весь набор (id в порядке модели, как у columnIds
       * №36). Один интент = одна мутация = один undo-шаг (№25) и один эффект
       * кармана (№26). id адресуют таб-строки, полосы и строки-члены полос:
       * член пары уходит — сосед выживает; отказ части набора = отказ всего
       * (line-not-found): тетрадь, история и карман не тронуты, id не жгутся
       * (№19 — домену генерировать нечего).
       */
      readonly type: 'delete-lines';
      readonly lineIds: readonly EntityId[];
    }
  | {
      /**
       * Разделить текст-строку на лево/право (Т2а S5): по половине длины —
       * левая сохраняет id и весь текст, правая рождается пустой ('') и
       * полноценной (свежий id через генератор №19). Один интент = один
       * undo-шаг (№25) и один эффект кармана (№26). Отказы валидирует
       * домен до генерации id — id не жгутся (№19): line-not-found /
       * line-not-text (цель — таб-строка или полоса) / band-full (в полосе
       * уже пара, Т2а A3) / too-short-to-split (половина длины ниже
       * минимума, Т2а A8).
       */
      readonly type: 'split-text-line';
      readonly lineId: EntityId;
    }
  | {
      /**
       * Изменить длину текст-строки (Т2а, этап 7, S7): commit драга
       * вертикального ребра пунктирной рамки — доля ширины документа
       * (§2), один интент = один undo-шаг (№25) и один эффект кармана
       * (№26). Долю клампует резолвер домена (A8: минимум MIN_TEXT_LINE_LENGTH,
       * сосед пары скользит с сохранением длины — максимум 1 − сосед,
       * край документа: максимум 1, A4); те же границы валидирует домен
       * ('line-not-found' / 'line-not-text' / 'invalid-length') — отказ не
       * пишет ни историю, ни карман. Длина без изменений — no-op без шага
       * истории (ADR-0007, решение 3): превью драга живёт в UI-состоянии
       * (A6), история пишется один раз на отпускании.
       */
      readonly type: 'resize-text-line';
      readonly lineId: EntityId;
      readonly length: number;
    }
  | {
      /**
       * Объединить соседние текст-строки (Т2а S6): горизонталь — пара одной
       * полосы (длина = сумме, позиция левой), вертикаль — 2+ подряд
       * полосы-одиночки (длина = самой длинной, позиция верхней); тексты
       * через '\n'. Цели — id строк мульти-выделения в порядке модели (как
       * у delete-lines, Т2а S3). Один интент = одна мутация = один undo-шаг
       * (№25) и один эффект кармана (№26). Всё прочее — отказ
       * 'lines-not-mergeable' (единственный код отказа, Т2а S6): соседство,
       * виды и смеси валидирует домен до мутации — тетрадь, история и
       * карман не тронуты; id не генерируются вовсе (№19: выживают id
       * левой/верхней строк и полос).
       */
      readonly type: 'merge-text-lines';
      readonly lineIds: readonly EntityId[];
      /**
       * Строки переноса членов (правка «высота = сумма», 2026-12-06):
       * id строки → число строк переноса её контента, измеренное
       * UI-слоем своим measurer'ом (домен текст не измеряет — R1).
       * Не задано — домен считает член высотой min 1. Пишется в minRows
       * результата: сумма эффективных высот членов.
       */
      readonly memberRows?: Readonly<Record<string, number>>;
    }
  | {
      /** Отменить последнее действие: снимок тетради до мутации (№25, №37). */
      readonly type: 'undo';
    }
  | {
      /** Вернуть отменённое: восстановить последний отменённый снимок (№37). */
      readonly type: 'redo';
    };

/** Интенты-мутации: всё, кроме undo/redo — те обслуживает история (№25, №37). */
export type MutationIntent = Exclude<
  EditorIntent,
  { readonly type: 'undo' } | { readonly type: 'redo' }
>;

// ─── Предупреждение, эффекты, карман (№26) ──────────────────────────────────

/**
 * Предупреждение об отказанной операции — код ошибки модели (11а ревью
 * ST-5): экранного текста в состоянии нет, Entry мапит код в строку
 * словаря (№31), не зная, какая операция отказала. Доменный debug-текст
 * (ModelError.message) остаётся в домене и в UI-состояние не попадает.
 */
export interface EditorWarning {
  readonly code: ModelErrorCode;
}

/**
 * Эффект конвейера — побочное действие стадии 4 PERSIST (data-flow.md).
 * Единственный эффект этапа 5 — запись черновика в карман (№26); новые виды
 * побочных действий добавляются вариантами этого union.
 */
export type EditorEffect = {
  readonly kind: 'write-pocket';
  readonly notebook: Notebook;
};

/**
 * Запись черновика в карман автосохранения (№26) — единственная
 * инфраструктурная возможность контроллера редактора (R2-инверсия):
 * интерфейс объявлен потребителем, реализацию (expo-file-system, этап 7)
 * вводят на Entry-уровне (R3). Реализация обязана не бросать: отказ записи
 * не блокирует и не отменяет действие (спека pocket.md).
 */
export interface PocketWriter {
  write(notebook: Notebook): void;
}

/** Состояние редактора — единственный источник истины для Entry-уровня. */
export interface EditorState {
  readonly notebook: Notebook;
  readonly mode: EditMode;
  /** Выделение для UI; операции ссылаются на цели по явным id. */
  readonly selection: Selection | null;
  /** Последнее предупреждение об отказе; успешное действие его снимает. */
  readonly warning: EditorWarning | null;
  /** История отмен (№25, №37) — см. history.ts. */
  readonly history: EditorHistory;
}

/** Результат applyIntent: новое состояние + эффекты стадии PERSIST. */
export interface ApplyResult {
  readonly state: EditorState;
  readonly effects: readonly EditorEffect[];
}
