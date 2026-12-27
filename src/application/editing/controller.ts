// Контроллер редактора (этапы 5–6) — конвейер «интент → мутация модели →
// push undo (№25) → сброс redo (№37) → эффект кармана (№26)».
// Спеки: docs/specs/domains/editing/README.md (конвейер), data-flow.md
// (пятистадийный конвейер), cell-and-column-menus.md (отказ не пишет историю).
// Слой Application (R2): вызывает Domain напрямую, карман (Infrastructure)
// получает только через интерфейс PocketWriter (см. types.ts), реализацию
// которого вводит Entry-уровень; фреймворков и тестовых библиотек нет.

import type { IdGenerator } from '../../domain/tabulature/ids';
import type {
  EntityId,
  ModelErr,
  ModelError,
  ModelOk,
  ModelResult,
  Notebook,
  TabLine,
} from '../../domain/tabulature/types';
import {
  addColumnText,
  captureColumnsFragment,
  clearColumn,
  createTabLine,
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
  removeNote,
  replaceColumns,
  resizeTextLine,
  setBarline,
  splitTabLineAtSystem,
  splitTextLine,
} from '../../domain/tabulature/model';
import type { HistoryStep } from './history';
import { emptyHistory, popRedo, popUndo, pushSnapshot } from './history';
import { ribbonLineKind } from './line-selection';
import type {
  ApplyResult,
  EditorClipboard,
  EditorIntent,
  EditorState,
  MoveContainerTargetRef,
  MutationIntent,
  Selection,
} from './types';

/** Конструктор успеха для внутренних помощников контроллера (EXECUTE). */
function ok<T>(value: T): ModelOk<T> {
  return { ok: true, value };
}

/** Конструктор отказа для внутренних помощников контроллера (EXECUTE). */
function err(code: ModelError['code'], message: string): ModelErr {
  return { ok: false, error: { code, message } };
}

// ─── Начальное состояние ────────────────────────────────────────────────────

/**
 * Начальное состояние редактора (№38, №40): тетрадь и режим задаёт вызывающая
 * сторона — новая тетрадь открывается сразу в правке, существующая — в чтении;
 * выделение пустое, предупреждений нет, история пуста.
 */
export function initialEditorState(notebook: Notebook, mode: EditorState['mode']): EditorState {
  return {
    notebook,
    mode,
    selection: null,
    warning: null,
    history: emptyHistory(),
    clipboard: null,
  };
}

// ─── Диспетчер мутаций ──────────────────────────────────────────────────────

/**
 * Одна мутация модели по интенту — стадия 3 EXECUTE (data-flow.md): чистый
 * вызов домена, ошибки — значения. Цели заданы явными id; id-генератор
 * передаётся явно (R6) — свежие сущности получают свежие id (№19).
 * Аргументы, известные контроллеру, валидируются до фабрик строк (тур-3
 * ревью ST-5, находка 2а; columnCount — с тур-2 находки 5): отказ вставки
 * строки не сжигает выданные id — фабрика при отказе не вызывается вовсе.
 */
/**
 * Контракт позиции insertLine — целое в 0..lines.length — поднят в контроллер
 * (тур-3 ревью ST-5, находка 2а): обе фабрики строк вызываются только после
 * проверки позиции, чтобы отказ вставки не сжигал выданные id. Проверка
 * дублирует insertLine (модель валидирует после фабрики) — копия контракта
 * принята сознательно, вариантом «а» ревью.
 */
function positionOutOfRange(notebook: Notebook, position: number): ModelResult<Notebook> | null {
  if (Number.isInteger(position) && position >= 0 && position <= notebook.lines.length) {
    return null;
  }
  return {
    ok: false,
    error: {
      code: 'position-out-of-range',
      message: `позиция ${String(position)} вне диапазона 0..${String(notebook.lines.length)} (№36)`,
    },
  };
}

/**
 * Мутации тетради — всё, кроме undo/redo (обслуживает история, №25, №37)
 * и кроме copy-columns («Копировать» — не мутация: снимок в буфер сессии
 * ведёт applyIntent напрямую, ТЗ-7 §Т6).
 */
type NotebookMutationIntent = Exclude<MutationIntent, { readonly type: 'copy-columns' }>;

/**
 * План стыка-цели move-container (Т2б) — БЕЗ мутаций и без gen (№19):
 * разрез источника ещё не сделан, сжигать нечего, все тихие отмены (гонки
 * мутаций посреди жеста) стоят ноль. Стык внутри многосистемной таб-строки
 * даёт splitTarget — разрез цели контроллер исполняет ПОСЛЕ разреза
 * источника; голова хранит id строки, поэтому позиция «перед строкой»
 * beforeLineId резолвится findIndex и после обоих разрезов (перед свежим
 * хвостом цели = index(владельца) + 1).
 */
type MoveContainerPlan =
  | { readonly cancelled: true }
  | {
      /** Разрез цели по системе — только когда стык внутри её систем. */
      readonly splitTarget: { readonly lineId: EntityId; readonly ordinal: number } | null;
      /** null — конец ленты; иначе позиция «перед строкой» с этим id. */
      readonly beforeLineId: EntityId | null;
    };

function planMoveContainerTarget(
  current: Notebook,
  targetRef: MoveContainerTargetRef,
  sourceLineId: EntityId,
  sourceOrdinal: number,
): MoveContainerPlan {
  const before = targetRef.before;
  if (before === null) {
    return { splitTarget: null, beforeLineId: null };
  }
  const ordinal = before.systemOrdinal;
  if (ordinal !== null && !Number.isInteger(ordinal)) {
    return { cancelled: true };
  }
  const owner = current.lines.find((line) => line.id === before.lineId);
  if (owner === undefined) {
    return { cancelled: true }; // гонка: цель убита мутацией посреди жеста
  }
  if (owner.kind === 'text-band') {
    // Ряд полосы: стык перед полосой; нумерация системы у полосы не смыслится.
    if (ordinal !== null) {
      return { cancelled: true };
    }
    return { splitTarget: null, beforeLineId: owner.id };
  }
  if (owner.id === sourceLineId && ordinal !== null && ordinal >= sourceOrdinal) {
    // Стык на хвосте источника или внутри него: порядок рядов не меняется —
    // «drop на себя» (резолвер фильтрует, здесь страховка той же семантики).
    return { cancelled: true };
  }
  if (ordinal === null || ordinal <= 0) {
    return { splitTarget: null, beforeLineId: owner.id };
  }
  return { splitTarget: { lineId: owner.id, ordinal }, beforeLineId: owner.id };
}

function runMutation(
  notebook: Notebook,
  intent: NotebookMutationIntent,
  gen: IdGenerator,
  clipboard: EditorClipboard,
): ModelResult<Notebook> {
  switch (intent.type) {
    case 'insert-note':
      return insertNote(
        notebook,
        { lineId: intent.lineId, columnId: intent.columnId, stringIndex: intent.stringIndex },
        intent.fret,
        gen,
      );
    case 'edit-note':
      return editNoteFret(
        notebook,
        { lineId: intent.lineId, columnId: intent.columnId, stringIndex: intent.stringIndex },
        intent.fret,
      );
    case 'delete-note':
      return removeNote(notebook, {
        lineId: intent.lineId,
        columnId: intent.columnId,
        stringIndex: intent.stringIndex,
      });
    case 'set-barline':
      return setBarline(notebook, intent.lineId, intent.columnId);
    case 'insert-column':
      return insertColumn(notebook, intent.lineId, intent.columnId, intent.side, gen);
    case 'clear-column':
      return clearColumn(notebook, intent.lineId, intent.columnId);
    case 'delete-column':
      return deleteColumn(notebook, intent.lineId, intent.columnId);
    case 'add-column-text':
      return addColumnText(notebook, intent.lineId, intent.columnId, intent.text, gen);
    case 'edit-column-text':
      return editColumnText(notebook, intent.lineId, intent.textId, intent.text);
    case 'insert-tab-line': {
      // Контракты columnCount и позиции валидирует контроллер до фабрики
      // (тур-2 ревью ST-5, находка 5; тур-3 находка 2а): createTabLine
      // columnCount не проверяет — NaN дал бы «успешную» строку без колонок,
      // позицию проверяет insertLine, но уже после фабрики. Обе проверки до
      // createTabLine: на отказе не сгорают выданные id. Скрытую возможность
      // UI гарантирует Math.max(1, systemCapacity(...)); intent —
      // транспортный вход.
      if (!Number.isInteger(intent.columnCount) || intent.columnCount < 0) {
        return {
          ok: false,
          error: {
            code: 'invalid-notebook',
            message: `columnCount таб-строки — целое ≥ 0, получено ${intent.columnCount}`,
          },
        };
      }
      const refusedPosition = positionOutOfRange(notebook, intent.position);
      if (refusedPosition !== null) {
        return refusedPosition;
      }
      const line: TabLine = createTabLine(intent.columnCount, gen);
      return insertLine(notebook, line, intent.position, gen);
    }
    case 'insert-text-line': {
      // Та же дисциплина, что у таб-строки (2а): позиция до createTextLine —
      // отказ вставки не сжигает id строки. Голая TextLine нормализуется
      // в полосу из одной строки на границе модели (Т2а A1): fresh id полосы
      // вставка берёт у gen после своих проверок — отказ не сжигает его.
      const refusedPosition = positionOutOfRange(notebook, intent.position);
      if (refusedPosition !== null) {
        return refusedPosition;
      }
      const line = createTextLine(intent.text, gen);
      return insertLine(notebook, line, intent.position, gen);
    }
    case 'move-line':
      // Drop drag'а (№36): один жест = один moveLine. Контракты id и позиции
      // валидирует модель (line-not-found / position-out-of-range) — id здесь
      // не генерируются, сжигать нечего, дублировать проверки не нужно.
      return moveLine(notebook, intent.lineId, intent.toPosition);
    case 'move-container': {
      // Перемещение контейнера (Т2б, вариант А): drop реструктуризацией строк.
      // Один интент = одна составная мутация = ровно один undo-шаг (№25) и один
      // эффект кармана (№26): undo-снимок делает сам конвейер applyIntent до
      // runMutation, так что составная операция откатывается одним шагом к
      // исходной группировке строк. Атомарность — как у delete-selected-columns:
      // шаги гоняются на локальной копии, первый отказ отбрасывает её — тетрадь,
      // история и карман не тронуты. Порядок шагов держит id-дисциплину (№19):
      // сначала безмутационный план цели (все тихие отмены — до gen), затем
      // разрезы, id которых уже точно уходят в результат.
      const { containerRef, targetRef, targetWidthChars: width } = intent;
      const plan = planMoveContainerTarget(
        notebook,
        targetRef,
        containerRef.lineId,
        containerRef.systemOrdinal ?? 0,
      );
      if ('cancelled' in plan) {
        return ok(notebook); // тихая отмена: та же ссылка — no-op конвейера
      }
      let current = notebook;
      if (containerRef.systemOrdinal !== null) {
        // ─── Таб-контейнер: разрез хвоста систем + позиционирование ───
        const k = containerRef.systemOrdinal;
        const wholeLine = k === 0;
        let movingId = containerRef.lineId;
        if (!wholeLine) {
          // Хвост систем с захваченной — свежая строка сразу после головы
          // (контракт splitTabLineAtSystem); ordinal и ширину валидирует
          // домен ДО gen (№19).
          const cut = splitTabLineAtSystem(current, containerRef.lineId, k, width, gen);
          if (!cut.ok) {
            return cut;
          }
          current = cut.value;
          const headPos = current.lines.findIndex((line) => line.id === containerRef.lineId);
          const tail = current.lines[headPos + 1];
          if (tail === undefined || tail.kind !== 'tab') {
            // Контракт splitTabLineAtSystem нарушен — недостижимая страховка.
            return err('invalid-notebook', '«Переместить»: хвост разреза не найден за головой');
          }
          movingId = tail.id;
        }
        if (plan.splitTarget !== null) {
          // Стык внутри многосистемной цели: разрез, хвост цели встаёт за
          // головой (id головы сохранён — позиция резолвится по нему ниже).
          const split = splitTabLineAtSystem(
            current,
            plan.splitTarget.lineId,
            plan.splitTarget.ordinal,
            width,
            gen,
          );
          if (!split.ok) {
            return split;
          }
          current = split.value;
        }
        // Позиция стыка: у разрезанной цели — сразу за головой (id сохранён),
        // у целого стыка — перед строкой-владельцем, конец ленты — длина.
        const insertPos =
          plan.splitTarget !== null
            ? current.lines.findIndex((line) => line.id === plan.beforeLineId) + 1
            : plan.beforeLineId === null
              ? current.lines.length
              : current.lines.findIndex((line) => line.id === plan.beforeLineId);
        if (insertPos === -1) {
          return ok(notebook); // страховка гонки: цель стыка исчезла
        }
        const movingPos = current.lines.findIndex((line) => line.id === movingId);
        if (movingPos === -1) {
          return ok(notebook);
        }
        if (wholeLine) {
          // Вся строка — хвост (k = 0): тривиальная перестановка moveLine
          // (№36): toPosition — нумерация ПОСЛЕ удаления строки.
          const toPosition = insertPos > movingPos ? insertPos - 1 : insertPos;
          return moveLine(current, movingId, toPosition);
        }
        // Свежий хвост (k > 0): снять с места разреза и вставить на стык тем же
        // объектом — id колонок, нот и текстов сохраняются (№19); gen тратился
        // только на решённые разрезы, после них отказов нет.
        const tail = current.lines[movingPos];
        const adjusted = insertPos > movingPos ? insertPos - 1 : insertPos;
        const removed = deleteLine(current, movingId);
        if (!removed.ok) {
          return removed;
        }
        return insertLine(removed.value, tail, adjusted, gen);
      }
      // ─── Текст-контейнер (член полосы, Т2а) ───
      const bandPos = current.lines.findIndex(
        (line) =>
          line.kind === 'text-band' &&
          line.lines.some((member) => member.id === containerRef.lineId),
      );
      if (bandPos === -1) {
        return err('line-not-found', `строка «${containerRef.lineId}» не найдена в ленте`);
      }
      const band = current.lines[bandPos];
      if (band.kind !== 'text-band') {
        return err('line-not-found', `строка «${containerRef.lineId}» не найдена в ленте`);
      }
      if (plan.splitTarget !== null) {
        // Текст-строка между системами: разрез таб-цели (легально — лента
        // смешивает виды, №6), вставка перед свежим хвостом цели.
        const split = splitTabLineAtSystem(
          current,
          plan.splitTarget.lineId,
          plan.splitTarget.ordinal,
          width,
          gen,
        );
        if (!split.ok) {
          return split;
        }
        current = split.value;
      }
      const insertPos =
        plan.splitTarget !== null
          ? current.lines.findIndex((line) => line.id === plan.beforeLineId) + 1
          : plan.beforeLineId === null
            ? current.lines.length
            : current.lines.findIndex((line) => line.id === plan.beforeLineId);
      if (insertPos === -1) {
        return ok(notebook); // страховка гонки: цель стыка исчезла
      }
      const movedPos = current.lines.findIndex((line) => line.id === band.id);
      if (movedPos === -1) {
        return ok(notebook);
      }
      if (band.lines.length === 1) {
        // Одиночка — контейнер = вся полоса: тривиальная перестановка moveLine
        // (Т2б §5: «текст-строка — тривиальный moveLine»); стык на своём месте
        // даёт toPosition = текущему индексу — та же ссылка, no-op конвейера.
        const toPosition = insertPos > movedPos ? insertPos - 1 : insertPos;
        return moveLine(current, band.id, toPosition);
      }
      // Член пары: полоса теряет члена (сосед выживает с id полосы —
      // deleteLines, Т2а S3), член встаёт на стык самостоятельной полосой —
      // свежий id полосы у gen (№19), id самого члена сохраняется; gen —
      // после всех проверок, отказ выше его не сжёг.
      const member = band.lines.find((line) => line.id === containerRef.lineId);
      if (member === undefined) {
        return err('line-not-found', `строка «${containerRef.lineId}» не найдена в ленте`);
      }
      const extracted = deleteLines(current, [containerRef.lineId]);
      if (!extracted.ok) {
        return extracted;
      }
      // Полоса ряда не теряла (выжил сосед) — insertPos не сдвигается.
      return insertLine(extracted.value, member, insertPos, gen);
    }
    case 'edit-text-line':
      // Правка текста текст-строки (Т2а S8): непустоту после trim и адресацию
      // по члену полосы валидирует домен ('empty-text' / 'line-not-found');
      // текст без изменений — no-op без шага истории (ADR-0007, решение 3).
      return editTextLine(notebook, intent.lineId, intent.text);
    case 'delete-line':
      // Корзина и «вся строка» в «Удалить выбранное» (№36): deleteLine
      // уносит строку любого вида, таб-строка — каскадом колонок (№19).
      return deleteLine(notebook, intent.lineId);
    case 'delete-lines':
      // Т2а S3: «Удалить строку» меню строки и «Удалить строки (N)»
      // мульти-выделения — один интент = одна мутация = один undo-шаг (№26).
      // Домен резолвит весь набор ДО мутации: отказ части = отказ всего —
      // на отказе тетрадь, история и карман не тронуты (предупреждение
      // кладёт конвейер), id не жгутся (№19: deleteLines gen не принимает).
      return deleteLines(notebook, intent.lineIds);
    case 'split-text-line':
      // Разделение текст-строки на лево/право (Т2а S5): адресацию цели,
      // «одинокая в полосе» (A3) и минимум длины (A8) валидирует домен ДО
      // выдачи id правой половины — отказ не сжигает id (№19), gen здесь
      // транспортный (R6). Один интент = один undo-шаг (№26).
      return splitTextLine(notebook, intent.lineId, gen);
    case 'merge-text-lines':
      // Объединение соседних текст-строк (Т2а S6): соседство, виды и смеси
      // валидирует домен до мутации — единственный код отказа
      // 'lines-not-mergeable', тетрадь/история/карман не тронуты, gen не
      // нужен вовсе (id левой/верхней строк и полос выживают, №19).
      // Один интент = один undo-шаг (№26). memberRows — измеренные UI строки
      // переноса членов (правка «высота = сумма»): домен пишет сумму в
      // minRows результата; без карты считает каждый член высотой min 1.
      return mergeTextLines(notebook, intent.lineIds, intent.memberRows);
    case 'resize-text-line':
      // Размер текст-строки (Т2а S7): commit драга ребра рамки — долю
      // клампует резолвер домена, границы и адресацию цели валидирует
      // resizeTextLine ('invalid-length' / 'line-not-found' /
      // 'line-not-text'); no-op (длина без изменений) — та же ссылка
      // тетради, конвейер не пишет ни историю, ни карман (ADR-0007,
      // решение 3). gen не нужен — новых id нет (№19). Один интент = один
      // undo-шаг (№26).
      return resizeTextLine(notebook, intent.lineId, intent.length);
    case 'delete-selected-columns': {
      // «Удалить выбранное» (№36): атомарная последовательность каскадных
      // удалений колонок (№19) — для конвейера это одна мутация (ровно один
      // undo-шаг №25 и один эффект кармана №26). Пустой список колонок —
      // отказ до мутаций (та же дисциплина, что у columnCount таб-строки);
      // первый отказ останавливает последовательность: промежуточные удаления
      // отбрасываются вместе с локальной копией — тетрадь, история и карман
      // не тронуты, предупреждение кладёт сам конвейер applyIntent.
      if (intent.columnIds.length === 0) {
        return {
          ok: false,
          error: {
            code: 'invalid-notebook',
            message: '«Удалить выбранное»: список колонок пуст',
          },
        };
      }
      let current = notebook;
      for (const columnId of intent.columnIds) {
        const step = deleteColumn(current, intent.lineId, columnId);
        if (!step.ok) {
          return step;
        }
        current = step.value;
      }
      return { ok: true, value: current };
    }
    case 'replace-columns': {
      // «Заменить» диапазона (Т6): доменная replaceColumns делает атомарно
      // «удалить диапазон (каскад текстов №19) + вставить клоны со свежими
      // id ВСЕХ сущностей (колонки, ноты, тексты — №19)» — для конвейера
      // одна мутация: ровно один undo-шаг (№25) и один эффект кармана
      // (№26). Содержимое — снимок state.clipboard на момент «Копировать»
      // (буфер вне истории тетради: undo/redo его не трогают — ТЗ-7 §Т6).
      // Тип-гейтинг (ТЗ-7 §Т6): цель адресована колонками таб-строки,
      // поэтому совместим буфер только вида 'tab' — пустой буфер
      // (invalid-notebook) и текст-фрагмент (clipboard-type-mismatch)
      // отказывают ДО мутации: тетрадь, история и карман не тронуты,
      // id не жгутся (№19 — gen не доходит до домена). Тот же гейт держит
      // меню (кнопка «Заменить» скрыта без совместимого буфера, Т5).
      if (clipboard === null) {
        return {
          ok: false,
          error: {
            code: 'invalid-notebook',
            message: '«Заменить»: буфер пуст — сначала «Копировать»',
          },
        };
      }
      if (clipboard.kind !== 'tab') {
        return {
          ok: false,
          error: {
            code: 'clipboard-type-mismatch',
            message: '«Заменить»: буфер не содержит колонок таб-строки',
          },
        };
      }
      return replaceColumns(
        notebook,
        intent.lineId,
        intent.columnIds,
        { columns: clipboard.columns, texts: clipboard.texts },
        gen,
      );
    }
  }
}

// ─── Санитизация выделения (ревью ST-5, находка 5в) ─────────────────────────

/**
 * Стирает ссылки выделения, не резолвящиеся в получившейся тетради:
 * undo/redo откатил строку или колонку, мутация удалила цель — до экрана
 * не доходит «призрачное» выделение, меню которого действует по
 * несуществующим id. Валидное выделение сохраняется: undo вставки строки
 * не гасит панели, если выбранная ячейка жива. Undo и redo симметричны.
 * Ячейка жива, только если её струна существует (тур-3 ревью ST-5,
 * находка 1а): stringIndex вне tuning строки стирает выделение — иначе
 * панель ладов оставалась бы над несуществующей струной и каждое её
 * действие давало бы string-index-out-of-range. На текущем коде сценарий
 * недостижим (tuning постоянен, строки не редактируются) — проверка
 * страхует этап 6 (редактирование строк).
 */
function sanitizeSelection(notebook: Notebook, selection: Selection | null): Selection | null {
  if (selection === null) {
    return null;
  }
  if (selection.kind === 'lines') {
    // Набор строк (Т2а S2) санитизируется ПОТОЧЕЧНО, а не целиком: исчезнувшие
    // строки отбрасываются, живые остаются — undo удаления одной строки не гасит
    // выделение остальных, мутация deleteLine одной строки не роняет набор.
    // Отличие от column-range осознанное: набор — независимые члены, диапазон —
    // один связный объект («как в тексте»), терять его можно только целиком.
    // Опустевший набор — стирается: пустое выделение не выражено (Selection |
    // null), и меню мульти-выделения не должно жить без членов.
    const alive = selection.lineIds.filter((lineId) => ribbonLineKind(notebook, lineId) !== null);
    return alive.length > 0 ? { ...selection, lineIds: alive } : null;
  }
  const line = notebook.lines.find((l) => l.id === selection.lineId);
  if (line === undefined || line.kind !== 'tab') {
    return null;
  }
  if (selection.kind === 'column-range') {
    // Диапазон (№36) жив, только если жива КАЖДАЯ его колонка: undo/redo
    // вернули тетрадь без одной из них — выделение стирается целиком,
    // иначе «Удалить выбранное» удаляло бы по несуществующим id.
    const alive = selection.columnIds.every((columnId) =>
      line.columns.some((column) => column.id === columnId),
    );
    return alive ? selection : null;
  }
  const column = line.columns.find((c) => c.id === selection.columnId);
  if (column === undefined) {
    return null;
  }
  if (selection.kind === 'cell' && selection.stringIndex >= line.tuning.length) {
    return null;
  }
  return selection;
}

// ─── Конвейер applyIntent ───────────────────────────────────────────────────

/**
 * Применяет интент к состоянию редактора — конвейер этапа 5:
 *
 *   интент → гейтинг режима (№40) → мутация модели → push undo (№25) →
 *   → сброс redo (№37) → эффект кармана (№26).
 *
 * - В режиме чтения все интенты игнорируются без ошибок (№40); undo/redo
 *   разрешены — тулбар (№37) доступен в обоих режимах.
 * - Отказ мутации (ModelResult err) не меняет тетрадь, не пишет историю,
 *   не пишет карман; предупреждение кладётся в состояние.
 * - No-op мутация (ok, но тетрадь вернулась той же ссылкой — move-line
 *   «на месте») — «мутации нет» сквозь весь конвейер: ни undo-снимка
 *   (фантомный шаг съел бы слот окна ≤ 3 и чистил redo), ни кармана,
 *   состояние возвращается как есть (ADR-0007, решение 3; ревью этапа 6,
 *   находка 3а) — контракт не держится на единственном слое-отправителе.
 * - Успешная мутация снимает прежнее предупреждение; выделение Entry-уровень
 *   меняет по тапам, а конвейер только санитизирует: ссылки на строки и
 *   колонки, не существующие в получившейся тетради (откат undo/redo,
 *   удаление цели), стираются до доставки на экран — undo и redo симметричны
 *   (ревью ST-5, находка 5в).
 * - undo/redo обслуживает история (№25, №37): откат не толкает снимок, но
 *   меняет модель — карман следует за тетрадью и на откате (№26, pocket.md):
 *   отменённое действие не должно воскреснуть после крэша/kill процесса.
 *
 * Чистая функция: состояние не мутирует, эффекты возвращаются списком —
 * их исполняет Entry-уровень.
 */
export function applyIntent(
  state: EditorState,
  intent: EditorIntent,
  gen: IdGenerator,
): ApplyResult {
  // Гейтинг режима (№40): ввод игнорируется, тулбар живёт (№37).
  const isHistoryIntent = intent.type === 'undo' || intent.type === 'redo';
  if (state.mode === 'read' && !isHistoryIntent) {
    return { state, effects: [] };
  }

  const cleared: EditorState = { ...state, warning: null };

  if (intent.type === 'undo' || intent.type === 'redo') {
    // Ветки симметричны (13а ревью ST-5): направление задаёт pop,
    // дальше — общий конвейер «снимок → санитизация → карман (№26)».
    const pop = intent.type === 'undo' ? popUndo : popRedo;
    const step: HistoryStep | null = pop(state.history, state.notebook);
    if (step === null) {
      return { state, effects: [] };
    }
    return {
      state: {
        ...cleared,
        notebook: step.notebook,
        history: step.history,
        selection: sanitizeSelection(step.notebook, state.selection),
      },
      effects: [{ kind: 'write-pocket', notebook: step.notebook }],
    };
  }

  if (intent.type === 'copy-columns') {
    // «Копировать» (Т6) — НЕ мутация тетради: снимок колонок диапазона
    // (ноты + их тексты, исходные id — №19) кладётся в буфер сессии
    // (state.clipboard). Сквозь конвейер «мутации нет»: ни undo-снимка
    // (№25), ни эффекта кармана (№26), тетрадь возвращается той же
    // ссылкой; успешное копирование снимает прежнее предупреждение,
    // отказ кладёт новое и буфер не трогает (ТЗ-7 §Т6). Валидацию цели
    // (пустой список, строка нет/не таб, колонки нет) ведёт доменный
    // captureColumnsFragment — контроллер своей логики не добавляет.
    const capture = captureColumnsFragment(state.notebook, intent.lineId, intent.columnIds);
    if (!capture.ok) {
      return { state: { ...state, warning: { code: capture.error.code } }, effects: [] };
    }
    return {
      state: {
        ...cleared,
        clipboard: { kind: 'tab', columns: capture.value.columns, texts: capture.value.texts },
      },
      effects: [],
    };
  }

  // Снимок ДО мутации (№25) — та же ссылка, что ляжет в историю.
  const snapshot = state.notebook;

  const result = runMutation(state.notebook, intent, gen, state.clipboard);
  if (!result.ok) {
    // Отказ: тетрадь, история и карман не тронуты; предупреждение в состоянии.
    return {
      state: { ...state, warning: { code: result.error.code } },
      effects: [],
    };
  }

  // No-op (ADR-0007, решение 3): ok-результат с той же ссылкой тетради —
  // «мутации нет» на всём пути конвейера: без undo-снимка (фантомный шаг
  // занял бы слот окна ≤ 3 и оборвал redo-ветку без видимого изменения),
  // без эффекта кармана; прежнее предупреждение тоже не тронуто.
  if (result.value === state.notebook) {
    return { state, effects: [] };
  }

  return {
    state: {
      ...cleared,
      notebook: result.value,
      history: pushSnapshot(state.history, snapshot),
      selection: sanitizeSelection(result.value, state.selection),
    },
    effects: [{ kind: 'write-pocket', notebook: result.value }],
  };
}
