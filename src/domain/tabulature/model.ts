// Операции модели тетради (этап 2): чистые функции, иммутабельные обновления,
// ошибки — значения, не исключения (EXECUTE-конвенция data-flow.md).
// Инварианты и правила: docs/specs/domains/tabulature/notebook-model.md.
// Слой Domain (R1): без I/O и фреймворков; id-генератор передаётся явно (R6).
// Строки ленты — мутации модели: insertLine (этап 5, editing), deleteLine
// и moveLine (№36); undo-история (№25) и запись в карман (№26) — слои
// Application/Infrastructure.

import type {
  Column,
  ColumnText,
  ModelErr,
  ModelError,
  ModelOk,
  ModelResult,
  Notebook,
  Note,
  RawRibbonLine,
  RibbonLine,
  TabLine,
  TextBand,
  TextLine,
} from './types';
import {
  DEFAULT_DURATION,
  DEFAULT_TUNING,
  FORMAT_VERSION,
  MAX_COLUMN_TEXT_CHARS,
  MAX_COLUMN_TEXTS,
  MAX_FRET,
  MAX_TEXT_BAND_LINES,
  MIN_FRET,
  MIN_TEXT_LINE_LENGTH,
} from './types';
import { type IdGenerator } from './ids';
import { layoutTabLine } from '../layout-engine';

// ─── Конструкторы результата ────────────────────────────────────────────────

function ok<T>(value: T): ModelOk<T> {
  return { ok: true, value };
}

function err(code: ModelError['code'], message: string): ModelErr {
  return { ok: false, error: { code, message } };
}

// ─── Фабрики сущностей ──────────────────────────────────────────────────────

/**
 * Создаёт тетрадь: version (№22), стабильный id (№29), пустая лента (№6).
 * Генератор id обязателен (R6): вызывающая сторона владеет счётчиком id —
 * два вызова фабрик без gen дали бы дубли id (№19).
 */
export function createNotebook(name: string, gen: IdGenerator): Notebook {
  return {
    version: FORMAT_VERSION,
    id: gen('nb-'),
    name,
    albumId: null,
    lines: [],
  };
}

/**
 * Создаёт таб-строку из columnCount пустых контентных колонок (№20):
 * каждая ячейка — пауза. Контракт: columnCount — целое ≥ 0; модель
 * аргумент не валидирует (0 даёт строку без колонок). Ёмкость строки
 * (сколько колонок влезает на экран) считает вызывающая сторона —
 * это layout/редактирование, не модель.
 */
export function createTabLine(columnCount: number, gen: IdGenerator): TabLine {
  const columns: Column[] = [];
  for (let i = 0; i < columnCount; i++) {
    columns.push({ id: gen('c-'), kind: 'content', notes: [] });
  }
  return { kind: 'tab', id: gen('tl-'), columns, tuning: DEFAULT_TUNING, texts: [] };
}

/**
 * Создаёт текст-строку (Т2а): многострочный текст, к нотам не привязан.
 * length — доля ширины 0..1 (Т2а §2); аргумент не передан — поля нет вовсе
 * (нет поля = вся ширина): ключ-призрак `length: undefined` не создаётся,
 * чтобы JSON и undo/redo не тащили пустое поле.
 */
export function createTextLine(text: string, gen: IdGenerator, length?: number): TextLine {
  return {
    kind: 'text',
    id: gen('tx-'),
    text,
    ...(length === undefined ? {} : { length }),
  };
}

/**
 * Создаёт полосу из 1..2 текст-строк (Т2а §2): свежий id полосы, id членов
 * не меняются. Контракт: 1..2 строки — тип ограничивает кортежем; члены
 * уже существующими текст-строками (например, из другой полосы) быть не
 * должны — их id уже заняты (№19).
 */
export function createTextBand(
  lines: readonly [TextLine] | readonly [TextLine, TextLine],
  gen: IdGenerator,
): TextBand {
  return { kind: 'text-band', id: gen('tb-'), lines: [...lines] };
}

// ─── Нормализация чтения (Т2а A1, легаси-JSON) ──────────────────────────────

/**
 * Нормализация прочитанного JSON тетради в хранимую форму модели (Т2а A1):
 * голые TextLine старых тетрадей становятся полосами из одной строки —
 * свежий id полосы берётся у gen (№19), id самих текст-строк сохраняются.
 * Хранимые виды (tab, text-band) проводятся насквозь теми же ссылками.
 * FORMAT_VERSION не меняется (Т2а A1): это чтение, а не миграция — старые
 * JSON валидны и без полос, нормализация лишь приводит форму к инварианту
 * «в ленте только TabLine | TextBand». Нормализация идемпотентна (№14):
 * повторный проход по уже нормализованной тетради не зовёт gen и даёт
 * структурно тот же результат. Контент (лады, длины 0..1, дубли id, 1..2
 * строки в полосе) здесь не проверяется — это validateNotebook (№34);
 * нормализация отказывает только на нечитаемом каркасе (не объект, корневые
 * поля не тех типов, lines не массив, неизвестный вид строки).
 */
export function normalizeNotebook(raw: unknown, gen: IdGenerator): ModelResult<Notebook> {
  if (typeof raw !== 'object' || raw === null) {
    return err('invalid-notebook', 'тетрадь — не объект (№22)');
  }
  const root = raw as Record<string, unknown>;
  const version = root.version;
  const id = root.id;
  const name = root.name;
  const albumId = root.albumId;
  if (typeof version !== 'number') {
    return err('invalid-notebook', 'version не число (№22)');
  }
  if (typeof id !== 'string' || id === '') {
    return err('invalid-notebook', 'id тетради пуст/не строка (№29)');
  }
  if (typeof name !== 'string') {
    return err('invalid-notebook', 'name не строка (№29)');
  }
  if (albumId !== null && typeof albumId !== 'string') {
    return err('invalid-notebook', 'albumId не строка и не null (№30)');
  }
  const rawLines = root.lines;
  if (!Array.isArray(rawLines)) {
    return err('invalid-notebook', 'lines не массив (№6)');
  }
  const lines: RibbonLine[] = [];
  for (let i = 0; i < rawLines.length; i++) {
    const item: unknown = rawLines[i];
    if (typeof item !== 'object' || item === null) {
      return err('invalid-notebook', `строка ${String(i)} ленты — не объект (№6)`);
    }
    const kind = (item as { kind?: unknown }).kind;
    if (kind === 'tab' || kind === 'text-band') {
      lines.push(item as RibbonLine);
    } else if (kind === 'text') {
      // Голая TextLine старого формата → полоса из одной строки (Т2а A1).
      lines.push({ kind: 'text-band', id: gen('tb-'), lines: [item as TextLine] });
    } else {
      return err('invalid-notebook', `строка ${String(i)}: неизвестный вид строки (№6)`);
    }
  }
  return ok({ version, id, name, albumId, lines });
}

/**
 * Вставляет строку в ленту по позиции — единственный путь вставки строк
 * для runtime-кода (№36, с этапа 5: кнопка «+» и лонг-тап вставляют строки
 * только через неё). Позиция — индекс в ленте 0..lines.length
 * (lines.length — дописать в конец).
 *
 * Принимает хранимые виды строки (TabLine, TextBand) и голую TextLine
 * (RawRibbonLine, Т2а A1): голая текст-строка нормализуется в полосу из
 * одной строки — в ленте хранится только TabLine | TextBand. Нормализация
 * берёт свежий id полосы у gen (№19, R6), id самой текст-строки сохраняется.
 * Дисциплина «отказ не сжигает id» (№19): проверки вида, позиции и дублей id
 * выполняются ДО нормализации — при отказе gen не вызывается вовсе.
 * Дубли id (№19) проверяются по всем «строковым» id ленты: верхний уровень
 * и члены полос; для полосы проверяются и её собственный id, и id членов
 * (в том числе на дубль внутри самой полосы). Отказы: позиция не целое вне
 * 0..lines.length — position-out-of-range; строка не объект или неизвестного
 * вида (№6) — invalid-notebook; дубль строкового id — line-id-duplicate.
 * Иммутабельная вставка (EXECUTE, data-flow.md).
 */
export function insertLine(
  notebook: Notebook,
  line: RawRibbonLine,
  position: number,
  gen: IdGenerator,
): ModelResult<Notebook> {
  if (typeof line !== 'object' || line === null) {
    return err('invalid-notebook', 'строка ленты — не объект (№6)');
  }
  if (line.kind !== 'tab' && line.kind !== 'text' && line.kind !== 'text-band') {
    const lineId = String((line as { id?: unknown }).id);
    return err('invalid-notebook', `строка «${lineId}»: неизвестный вид строки (№6)`);
  }
  if (!Number.isInteger(position) || position < 0 || position > notebook.lines.length) {
    return err(
      'position-out-of-range',
      `позиция ${String(position)} вне диапазона 0..${String(notebook.lines.length)} (№36)`,
    );
  }
  // Все «строковые» id ленты: верхний уровень + члены полос (№19).
  const taken = new Set<string>();
  for (const existing of notebook.lines) {
    taken.add(existing.id);
    if (existing.kind === 'text-band') {
      for (const member of existing.lines) taken.add(member.id);
    }
  }
  const incomingIds =
    line.kind === 'text-band' ? [line.id, ...line.lines.map((m) => m.id)] : [line.id];
  for (const id of incomingIds) {
    if (taken.has(id)) {
      return err('line-id-duplicate', `строка «${id}» уже есть в ленте (№19, №36)`);
    }
    taken.add(id); // дубль внутри самой полосы тоже ловится (№19)
  }
  // Проверки пройдены — только теперь нормализация берёт id у gen (№19).
  const stored: RibbonLine =
    line.kind === 'text' ? { kind: 'text-band', id: gen('tb-'), lines: [line] } : line;
  const lines = [...notebook.lines];
  lines.splice(position, 0, stored);
  return ok({ ...notebook, lines });
}

/**
 * Удаляет строку ленты целиком по id — единственный путь удаления строк
 * для runtime-кода (№36: лонг-тап-корзина и случай целой строки
 * «Удалить выбранное»). id адресует строку любого вида: таб-строка уходит
 * вместе с колонками, каскад колонок (№19) уносит их ноты и тексты;
 * текст-строки не задеты (№6). Удаление последней строки даёт валидную
 * пустую ленту — validateNotebook принимает lines: [] (№6), пустота
 * отказом не служит. Отказ: id не живёт в ленте — line-not-found
 * (код каталога, прежний смысл). Иммутабельно (EXECUTE, data-flow.md).
 */
export function deleteLine(notebook: Notebook, lineId: string): ModelResult<Notebook> {
  const index = notebook.lines.findIndex((l) => l.id === lineId);
  if (index === -1) {
    return err('line-not-found', `строка «${lineId}» не найдена в ленте`);
  }
  const lines = notebook.lines.filter((_, i) => i !== index);
  return ok({ ...notebook, lines });
}

/**
 * Удаляет набор строк ленты одним вызовом (Т2а S3) — единственный путь
 * массового удаления строк для runtime-кода: «Удалить строку» меню строки
 * (одиночный набор) и «Удалить строки (N)» мульти-выделения (Т2а §2).
 * Один вызов = одна мутация: для конвейера это ровно один undo-шаг (№25)
 * и один эффект кармана (№26), как у «Удалить выбранное» (№36).
 *
 * id адресуют всё, что видно в ленте и плане (№19): таб-строку (система
 * уходит целиком, каскад колонок — №19), полосу по её id, строку-член полосы.
 * Член пары удаляется из полосы — сосед выживает с сохранением id полосы и
 * своей ссылки; удаление всех членов полосы уносит полосу. Пустой итог
 * валиден: validateNotebook принимает lines: [] (№6).
 *
 * Атомарность набора (Т2а S3): ВСЕ id резолвятся до мутации — отказ части
 * набора = отказ всего. Отказ (line-not-found на первом нечитаемом id,
 * пустой список — invalid-notebook) не мутирует тетрадь и не жжёт id (№19):
 * функция gen не принимает вовсе — ей нечего генерировать.
 * Иммутабельно (EXECUTE, data-flow.md).
 */
export function deleteLines(notebook: Notebook, lineIds: readonly string[]): ModelResult<Notebook> {
  if (lineIds.length === 0) {
    return err('invalid-notebook', '«Удалить строки»: список строк пуст');
  }
  // Все «строковые» id ленты: верхний уровень + члены полос (№19).
  const resolvable = new Set<string>();
  for (const line of notebook.lines) {
    resolvable.add(line.id);
    if (line.kind === 'text-band') {
      for (const member of line.lines) resolvable.add(member.id);
    }
  }
  for (const lineId of lineIds) {
    if (!resolvable.has(lineId)) {
      return err('line-not-found', `строка «${lineId}» не найдена в ленте`);
    }
  }
  const requested = new Set(lineIds);
  const lines: RibbonLine[] = [];
  for (const line of notebook.lines) {
    if (requested.has(line.id)) {
      continue; // таб-система целиком или полоса по её id (каскад, №19)
    }
    if (line.kind === 'text-band') {
      const survivors = line.lines.filter((member) => !requested.has(member.id));
      if (survivors.length === 0) {
        continue; // все члены удалены — полоса уходит
      }
      if (survivors.length !== line.lines.length) {
        // Член пары удалён — сосед выживает с СОХРАНЁННЫМ СТОЛБЦОМ (правка
        // «удаление без сдвига» 2026-12-06): офсет выжившего = его колонка
        // ДО удаления (сумма долей членов слева), запись явная — иначе
        // упаковка «сумма долей слева» сдвинула бы его влево, и правая
        // строка «стала бы левой». Колонка 0 — каноническая форма без поля.
        const survivor = survivors[0];
        // Колонка выжившего = позиция, где он сидел ДО удаления: у членов
        // слева учитывается их ЯВНЫЙ офсет (если есть), иначе — накопление
        // долей. Кламп [0, 1 − доля выжившего]: вырожденные пары (сумма
        // долей > 1 в чужих/старых JSON) не выписывают офсет за пределы
        // документа — колонка схлопывается в 0 (каноническая форма).
        let rawColumn = 0;
        let packedEnd = 0;
        for (const m of line.lines) {
          if (m.id === survivor.id) {
            rawColumn = m.offset ?? packedEnd;
            break;
          }
          packedEnd = Math.max(packedEnd, (m.offset ?? packedEnd) + (m.length ?? 1));
        }
        const column = Math.min(rawColumn, Math.max(0, 1 - (survivor.length ?? 1)));
        // Колонка 0 — выживший не меняется ВОВСЕ (та же ссылка: контракт
        // «затронута только полоса», тест пинает); с колонкой — копия
        // с явным офсетом.
        const next: TextLine =
          column > MERGE_LENGTH_EPS ? { ...survivor, offset: column } : survivor;
        lines.push({ ...line, lines: [next] });
        continue;
      }
    }
    lines.push(line);
  }
  return ok({ ...notebook, lines });
}

/**
 * Перемещает строку ленты по позиции — единственный путь перестановки строк
 * для runtime-кода (№36: один drag-drop = ровно один moveLine; дроп мимо
 * ленты не вызывает его вовсе). toPosition — целевой индекс, отсчитанный
 * по ленте после удаления строки: 0 — самый верх, lines.length - 1 — зазор
 * после текущей последней строки (нумерация зазоров драга). Перемещение
 * атомарно — remove-then-insert: относительный порядок остальных строк
 * сохранён, undo-история (№25) записывает одну мутацию, не две.
 * toPosition, равный текущему индексу строки, — валидный no-op: тетрадь
 * структурно не меняется. Отказы: id не живёт в ленте — line-not-found;
 * toPosition не целое вне 0..lines.length - 1 — position-out-of-range.
 * Иммутабельно (EXECUTE, data-flow.md).
 */
export function moveLine(
  notebook: Notebook,
  lineId: string,
  toPosition: number,
): ModelResult<Notebook> {
  const from = notebook.lines.findIndex((l) => l.id === lineId);
  if (from === -1) {
    return err('line-not-found', `строка «${lineId}» не найдена в ленте`);
  }
  const last = notebook.lines.length - 1;
  if (!Number.isInteger(toPosition) || toPosition < 0 || toPosition > last) {
    return err(
      'position-out-of-range',
      `позиция ${String(toPosition)} вне диапазона 0..${String(last)} (№36)`,
    );
  }
  if (toPosition === from) {
    return ok(notebook);
  }
  const lines = notebook.lines.filter((_, i) => i !== from);
  lines.splice(toPosition, 0, notebook.lines[from]);
  return ok({ ...notebook, lines });
}

/**
 * Отрезает от таб-строки хвост систем начиная с systemOrdinal (Т2б, вариант А):
 * голова (системы 0..ordinal-1) хранит id строки, хвост (системы ordinal..n)
 * становится самостоятельной таб-строкой со свежим id (№19) и вставляется
 * сразу после головы — контракт для контроллера: хвост живёт на позиции
 * index+1. Тексты колонок едут со своими колонками (№24: привязка по
 * columnId, №19), строй копируется.
 *
 * Границы систем резолвит тот же проход MEASURE→WRAP, что и рендер
 * (layoutTabLine на переданной целевой ширине, №14/№23): разрез по началу
 * системы всегда проходит по границе такта (№18) — система с номером ≥ 1
 * начинается сразу после черты, закрывшей предыдущую, поэтому разрез
 * «валиден всегда»; проверка «предыдущая колонка — черта» оставлена
 * контрактом-страховкой (недостижима на текущем wrap). Невидимые хвостовые
 * пустые колонки, сокращённые переносом из layout (№20), остаются в хвосте —
 * повторный перенос обеих частей воспроизводит виденные системы такт-в-такт
 * («визуально пользователь получил ровно то, что видел при драге»).
 *
 * Порядок колонок обеих частей — порядок модели; каждая часть повторно
 * переносится независимо (№28). Id колонок, нот и текстов не меняются (№19:
 * каскадная целость); свежий id один — у хвоста (№19, R6).
 *
 * Отказы (до gen — id не жгутся, №19): id не живёт в ленте или строка
 * не таб — line-not-found (единый код findTabLine); targetWidthChars — не целое
 * > 0, или systemOrdinal вне 1..systems.length-1 (0 — вся строка хвостом,
 * это тривиальный moveLine; length-1 — единственная система, резать нечего)
 * — position-out-of-range. Иммутабельно (EXECUTE, data-flow.md).
 */
export function splitTabLineAtSystem(
  notebook: Notebook,
  lineId: string,
  systemOrdinal: number,
  targetWidthChars: number,
  gen: IdGenerator,
): ModelResult<Notebook> {
  const ref = findTabLine(notebook, lineId);
  if (!ref.ok) {
    return ref;
  }
  const { line, index } = ref.value;
  if (!Number.isInteger(targetWidthChars) || targetWidthChars <= 0) {
    return err('invalid-notebook', `целевая ширина ${String(targetWidthChars)} — целое > 0 (Т2б)`);
  }
  const systems = layoutTabLine(line, targetWidthChars).systems;
  if (!Number.isInteger(systemOrdinal) || systemOrdinal < 1 || systemOrdinal >= systems.length) {
    return err(
      'position-out-of-range',
      `система ${String(systemOrdinal)} вне диапазона 1..${String(systems.length - 1)} (Т2б)`,
    );
  }
  const boundaryColumns = systems[systemOrdinal].columns;
  const boundaryColumnId = boundaryColumns[0]?.columnId;
  const boundaryIndex =
    boundaryColumnId === undefined
      ? -1
      : line.columns.findIndex((column) => column.id === boundaryColumnId);
  // Страховка контракта wrap (№18): на текущем переносе недостижимо —
  // система ≥ 1 всегда не пуста и всегда следует за чертой.
  if (
    boundaryColumnId === undefined ||
    boundaryIndex < 1 ||
    line.columns[boundaryIndex - 1].kind !== 'barline'
  ) {
    return err('invalid-notebook', `строка «${lineId}»: разрез не по границе такта (№18)`);
  }
  const headColumns = line.columns.slice(0, boundaryIndex);
  const tailColumns = line.columns.slice(boundaryIndex);
  const tailColumnIds = new Set(tailColumns.map((column) => column.id));
  const head: TabLine = {
    ...line,
    columns: headColumns,
    texts: line.texts.filter((text) => !tailColumnIds.has(text.columnId)),
  };
  const tail: TabLine = {
    kind: 'tab',
    id: gen('tl-'),
    columns: tailColumns,
    tuning: line.tuning,
    texts: line.texts.filter((text) => tailColumnIds.has(text.columnId)),
  };
  const lines = [...notebook.lines];
  lines.splice(index, 1, head, tail);
  return ok({ ...notebook, lines });
}

// ─── Внутренние помощники навигации ─────────────────────────────────────────

interface TabLineRef {
  line: TabLine;
  index: number;
}

function findTabLine(notebook: Notebook, lineId: string): ModelResult<TabLineRef> {
  const index = notebook.lines.findIndex((l) => l.id === lineId);
  if (index === -1) {
    return err('line-not-found', `строка «${lineId}» не найдена в ленте`);
  }
  const line = notebook.lines[index];
  if (line.kind !== 'tab') {
    return err('line-not-found', `строка «${lineId}» — не таб-строка`);
  }
  return ok({ line, index });
}

interface ColumnRef {
  line: TabLine;
  lineIndex: number;
  column: Column;
  columnIndex: number;
}

function findColumn(notebook: Notebook, lineId: string, columnId: string): ModelResult<ColumnRef> {
  const lineRes = findTabLine(notebook, lineId);
  if (!lineRes.ok) {
    return lineRes;
  }
  const { line, index: lineIndex } = lineRes.value;
  const columnIndex = line.columns.findIndex((c) => c.id === columnId);
  if (columnIndex === -1) {
    return err('column-not-found', `колонка «${columnId}» не найдена в таб-строке «${lineId}»`);
  }
  return ok({ line, lineIndex, column: line.columns[columnIndex], columnIndex });
}

/** Заменяет колонку на новую по индексу; возвращает обновлённую тетрадь. */
function replaceColumn(notebook: Notebook, ref: ColumnRef, column: Column): Notebook {
  const line: TabLine = {
    ...ref.line,
    columns: ref.line.columns.map((c, i) => (i === ref.columnIndex ? column : c)),
  };
  return replaceLine(notebook, ref.lineIndex, line);
}

function replaceLine(notebook: Notebook, index: number, line: RibbonLine): Notebook {
  return {
    ...notebook,
    lines: notebook.lines.map((l, i) => (i === index ? line : l)),
  };
}

/** Проверяет лад: целое в 0–24 (№3). */
function checkFret(fret: number): ModelErr | null {
  if (!Number.isInteger(fret) || fret < MIN_FRET || fret > MAX_FRET) {
    return err(
      'fret-out-of-range',
      `лад ${String(fret)} вне диапазона ${MIN_FRET}–${MAX_FRET} (№3)`,
    );
  }
  return null;
}

// ─── Ноты (№19, №20, №21) ───────────────────────────────────────────────────

export interface NoteTarget {
  readonly lineId: string;
  readonly columnId: string;
  readonly stringIndex: number;
}

/**
 * Вставляет ноту в пустую ячейку (№21): свежий id (№19), duration по
 * умолчанию — четверть (№4). Отказы: лад вне 0–24, струна вне строя,
 * ячейка занята (одна нота на струну в колонке, №20), колонка — черта (№18).
 */
export function insertNote(
  notebook: Notebook,
  target: NoteTarget,
  fret: number,
  gen: IdGenerator,
  duration: string = DEFAULT_DURATION,
): ModelResult<Notebook> {
  const fretErr = checkFret(fret);
  if (fretErr) {
    return fretErr;
  }
  const refRes = findColumn(notebook, target.lineId, target.columnId);
  if (!refRes.ok) {
    return refRes;
  }
  const ref = refRes.value;
  if (ref.column.kind === 'barline') {
    return err(
      'column-is-barline',
      `в колонку-черту «${target.columnId}» ноты не вставляются (№18)`,
    );
  }
  if (
    !Number.isInteger(target.stringIndex) ||
    target.stringIndex < 0 ||
    target.stringIndex >= ref.line.tuning.length
  ) {
    return err(
      'string-index-out-of-range',
      `струна ${target.stringIndex} вне строя (${ref.line.tuning.length} струн)`,
    );
  }
  if (ref.column.notes.some((n) => n.stringIndex === target.stringIndex)) {
    return err(
      'cell-not-empty',
      `ячейка (колонка «${target.columnId}», струна ${target.stringIndex}) занята (№20)`,
    );
  }
  const note: Note = {
    id: gen('n-'),
    stringIndex: target.stringIndex,
    fret,
    duration,
  };
  return ok(
    replaceColumn(notebook, ref, {
      ...ref.column,
      notes: [...ref.column.notes, note],
    }),
  );
}

/**
 * Меняет лад существующей ноты — id сохраняется (№21). Отказы: лад вне 0–24,
 * нота не найдена (пустая ячейка), колонка — черта (№18, там нот нет).
 */
export function editNoteFret(
  notebook: Notebook,
  target: NoteTarget,
  fret: number,
): ModelResult<Notebook> {
  const fretErr = checkFret(fret);
  if (fretErr) {
    return fretErr;
  }
  const refRes = findColumn(notebook, target.lineId, target.columnId);
  if (!refRes.ok) {
    return refRes;
  }
  const ref = refRes.value;
  if (ref.column.kind === 'barline') {
    return err('column-is-barline', `в колонке-черте «${target.columnId}» нот нет (№18)`);
  }
  const note = ref.column.notes.find((n) => n.stringIndex === target.stringIndex);
  if (!note) {
    return err(
      'note-not-found',
      `в ячейке (колонка «${target.columnId}», струна ${target.stringIndex}) нет ноты`,
    );
  }
  return ok(
    replaceColumn(notebook, ref, {
      ...ref.column,
      notes: ref.column.notes.map((n) =>
        n.stringIndex === target.stringIndex ? { ...n, fret } : n,
      ),
    }),
  );
}

/**
 * Удаляет ноту: ячейка очищается и остаётся в сетке как пауза (№20, №21).
 * Колонка сохраняется. Отказ: ноты в ячейке нет.
 */
export function removeNote(notebook: Notebook, target: NoteTarget): ModelResult<Notebook> {
  const refRes = findColumn(notebook, target.lineId, target.columnId);
  if (!refRes.ok) {
    return refRes;
  }
  const ref = refRes.value;
  const has = ref.column.notes.some((n) => n.stringIndex === target.stringIndex);
  if (!has) {
    return err(
      'note-not-found',
      `в ячейке (колонка «${target.columnId}», струна ${target.stringIndex}) нет ноты`,
    );
  }
  return ok(
    replaceColumn(notebook, ref, {
      ...ref.column,
      notes: ref.column.notes.filter((n) => n.stringIndex !== target.stringIndex),
    }),
  );
}

// ─── Тактовые черты (№18, №35) ──────────────────────────────────────────────

/**
 * Превращает колонку в колонку-черту (№18): колонка обязана быть контентной,
 * без нот и без текстов (в черте текстов нет, №18; отказ вместо тихой потери).
 * Отказы: уже черта, колонка с нотами/текстами, не найдено.
 */
export function setBarline(
  notebook: Notebook,
  lineId: string,
  columnId: string,
): ModelResult<Notebook> {
  const refRes = findColumn(notebook, lineId, columnId);
  if (!refRes.ok) {
    return refRes;
  }
  const ref = refRes.value;
  if (ref.column.kind === 'barline') {
    return err('barline-already-set', `колонка «${columnId}» уже черта (№18)`);
  }
  if (ref.column.notes.length > 0) {
    return err(
      'barline-column-not-empty',
      `в колонке «${columnId}» есть ноты — черта заблокирована (№18)`,
    );
  }
  const textCount = ref.line.texts.filter((t) => t.columnId === columnId).length;
  if (textCount > 0) {
    return err(
      'barline-column-not-empty',
      `у колонки «${columnId}» ${textCount} текст(ов) — в черте текстов нет (№18)`,
    );
  }
  return ok(replaceColumn(notebook, ref, { id: ref.column.id, kind: 'barline', notes: [] }));
}

/**
 * Снимает черту: остаётся обычная пустая контентная колонка (№35, №18).
 * Отказ: колонка не черта.
 */
export function clearBarline(
  notebook: Notebook,
  lineId: string,
  columnId: string,
): ModelResult<Notebook> {
  const refRes = findColumn(notebook, lineId, columnId);
  if (!refRes.ok) {
    return refRes;
  }
  const ref = refRes.value;
  if (ref.column.kind !== 'barline') {
    return err('barline-not-set', `колонка «${columnId}» не черта (№18)`);
  }
  return ok(replaceColumn(notebook, ref, { id: ref.column.id, kind: 'content', notes: [] }));
}

// ─── Колонки (№35) ──────────────────────────────────────────────────────────

/**
 * Вставляет пустую контентную колонку слева/справа от целевой (№35).
 * Работает и рядом с колонкой-чертой (№35: вставка для черты — как обычно).
 */
export function insertColumn(
  notebook: Notebook,
  lineId: string,
  columnId: string,
  side: 'left' | 'right',
  gen: IdGenerator,
): ModelResult<Notebook> {
  const refRes = findColumn(notebook, lineId, columnId);
  if (!refRes.ok) {
    return refRes;
  }
  const ref = refRes.value;
  const at = side === 'left' ? ref.columnIndex : ref.columnIndex + 1;
  const columns = [...ref.line.columns];
  columns.splice(at, 0, { id: gen('c-'), kind: 'content', notes: [] });
  return ok(replaceLine(notebook, ref.lineIndex, { ...ref.line, columns }));
}

/**
 * Очищает контентную колонку: ноты и тексты удаляются, колонка остаётся (№35).
 * Для колонки-черты «очистить» = снять черту (№35, №18).
 */
export function clearColumn(
  notebook: Notebook,
  lineId: string,
  columnId: string,
): ModelResult<Notebook> {
  const refRes = findColumn(notebook, lineId, columnId);
  if (!refRes.ok) {
    return refRes;
  }
  const ref = refRes.value;
  if (ref.column.kind === 'barline') {
    return clearBarline(notebook, lineId, columnId);
  }
  const line: TabLine = {
    ...ref.line,
    columns: ref.line.columns.map((c, i) => (i === ref.columnIndex ? { ...c, notes: [] } : c)),
    texts: ref.line.texts.filter((t) => t.columnId !== columnId),
  };
  return ok(replaceLine(notebook, ref.lineIndex, line));
}

/**
 * Удаляет колонку целиком — с нотами и текстами, каскад (№19, №35).
 * Тексты других колонок не задеты; текст-строки не задеты (№6).
 */
export function deleteColumn(
  notebook: Notebook,
  lineId: string,
  columnId: string,
): ModelResult<Notebook> {
  const refRes = findColumn(notebook, lineId, columnId);
  if (!refRes.ok) {
    return refRes;
  }
  const ref = refRes.value;
  const line: TabLine = {
    ...ref.line,
    columns: ref.line.columns.filter((c) => c.id !== columnId),
    texts: ref.line.texts.filter((t) => t.columnId !== columnId), // каскад (№19)
  };
  return ok(replaceLine(notebook, ref.lineIndex, line));
}

// ─── Буфер: замена диапазона колонок (Т6, этап 7) ───────────────────────────

/**
 * Фрагмент колонок для типизированного буфера (Т6): колонки диапазона
 * вместе с их текстами, в порядках строки-источника. Внутренние id —
 * исходные (буфер — снимок, не мутация); свежие id выдаёт replaceColumns
 * при вставке (№19), поэтому один фрагмент вставляется повторно без
 * конфликтов. Применение — только через replaceColumns: буфер не мутирует
 * тетрадь и не пишет карман до него (сессия, не тетрадь — ТЗ-7 §Т6).
 */
export interface ColumnsFragment {
  readonly columns: readonly Column[];
  readonly texts: readonly ColumnText[];
}

/**
 * Снимок колонок диапазона для буфера сессии (Т6: «Копировать») — чтение,
 * не мутация: тетрадь возвращается не тронутой, gen не принимается вовсе —
 * снимок носит ИСХОДНЫЕ id колонок, нот и текстов (№19), свежие id клонам
 * выдаёт replaceColumns при вставке, поэтому один снимок копируется
 * повторно без конфликтов. Колонки фрагмента — в порядке строки-источника
 * (независимо от порядка columnIds); тексты — только те, чья columnId живёт
 * в диапазоне (текст чужой колонки в фрагмент не попадает — вставлять его
 * потом было бы не на что). Отказы до всякого чтения контента: пустой
 * список — invalid-notebook; строка не найдена или не таб-строка —
 * line-not-found (те же коды, что у replaceColumns); колонка диапазона
 * не найдена в строке — column-not-found.
 */
export function captureColumnsFragment(
  notebook: Notebook,
  lineId: string,
  columnIds: readonly string[],
): ModelResult<ColumnsFragment> {
  const lineRes = findTabLine(notebook, lineId);
  if (!lineRes.ok) {
    return lineRes;
  }
  if (columnIds.length === 0) {
    return err('invalid-notebook', '«Копировать»: список колонок диапазона пуст');
  }
  const { line } = lineRes.value;
  for (const columnId of columnIds) {
    if (!line.columns.some((c) => c.id === columnId)) {
      return err('column-not-found', `колонка «${columnId}» не найдена в таб-строке «${lineId}»`);
    }
  }
  const rangeSet = new Set(columnIds);
  return ok({
    columns: line.columns.filter((c) => rangeSet.has(c.id)),
    texts: line.texts.filter((t) => rangeSet.has(t.columnId)),
  });
}

/**
 * Атомарная замена диапазона колонок таб-строки клонами фрагмента (Т6:
 * «Заменить» — удалить выделенный диапазон и вставить колонки из буфера,
 * один undo-шаг на конвейере ≤3, №25). Порядок клонов — порядок фрагмента;
 * блок встаёт на индекс самой левой колонки диапазона. Клоны получают
 * свежие id ВСЕХ сущностей — колонок, их нот и текстов (validateNotebook
 * держит глобальную уникальность id, №19), тексты перепривязываются на
 * новые columnId; тексты фрагмента без своей колонки во фрагменте
 * отбрасываются (некуда привязать; capture такие не производит).
 * Тексты заменённого диапазона уходят каскадом (№19).
 *
 * Дисциплина отказов: все проверки ДО первых вызовов генератора (№19 —
 * id не жгутся); на отказе тетрать возвращается той же ссылкой.
 * Непрерывность диапазона не требуется (цели — явные id, R6): связность
 * даёт вызывающая сторона (выделение «как в тексте», №36).
 */
export function replaceColumns(
  notebook: Notebook,
  lineId: string,
  rangeColumnIds: readonly string[],
  replacement: ColumnsFragment,
  gen: IdGenerator,
): ModelResult<Notebook> {
  const lineRes = findTabLine(notebook, lineId);
  if (!lineRes.ok) {
    return lineRes;
  }
  const { line, index: lineIndex } = lineRes.value;
  if (rangeColumnIds.length === 0) {
    return err('invalid-notebook', '«Заменить»: список колонок диапазона пуст');
  }
  if (replacement.columns.length === 0) {
    return err('invalid-notebook', '«Заменить»: фрагмент буфера без колонок');
  }
  // Все колонки диапазона существуют (column-not-found), левая — по индексу.
  const rangeIndexes: number[] = [];
  for (const columnId of rangeColumnIds) {
    const at = line.columns.findIndex((c) => c.id === columnId);
    if (at === -1) {
      return err('column-not-found', `колонка «${columnId}» не найдена в таб-строке «${lineId}»`);
    }
    rangeIndexes.push(at);
  }
  const insertAt = Math.min(...rangeIndexes);
  const rangeSet = new Set(rangeColumnIds);
  // Свежие id после всех проверок (№19): колонки, их ноты, их тексты.
  const idByOldColumn = new Map<string, string>();
  const clonedColumns: Column[] = replacement.columns.map((column) => {
    const id = gen('c-');
    idByOldColumn.set(column.id, id);
    return {
      id,
      kind: column.kind,
      notes: column.notes.map((note) => ({ ...note, id: gen('n-') })),
    };
  });
  const clonedTexts: ColumnText[] = [];
  for (const text of replacement.texts) {
    const newColumnId = idByOldColumn.get(text.columnId);
    if (newColumnId !== undefined) {
      clonedTexts.push({ id: gen('t-'), columnId: newColumnId, text: text.text });
    }
  }
  const keptColumns = line.columns.filter((c) => !rangeSet.has(c.id));
  const columns = [...keptColumns];
  columns.splice(insertAt, 0, ...clonedColumns);
  const keptTexts = line.texts.filter((t) => !rangeSet.has(t.columnId)); // каскад (№19)
  const nextLine: TabLine = {
    ...line,
    columns,
    texts: [...keptTexts, ...clonedTexts],
  };
  return ok(replaceLine(notebook, lineIndex, nextLine));
}

// ─── Тексты колонки (№6, №19, №35) ─────────────────────────────────────────

/**
 * Добавляет текст колонки: привязка по columnId (№19), максимум 3 на колонку
 * (№6) — 4-й отказывается (№35); длина больше MAX_COLUMN_TEXT_CHARS — отказ
 * column-text-too-long (№24: предупреждение, не обрезка и не перенос).
 * В колонку-черту тексты не добавляются (№18).
 */
export function addColumnText(
  notebook: Notebook,
  lineId: string,
  columnId: string,
  text: string,
  gen: IdGenerator,
): ModelResult<Notebook> {
  const refRes = findColumn(notebook, lineId, columnId);
  if (!refRes.ok) {
    return refRes;
  }
  const ref = refRes.value;
  if (ref.column.kind === 'barline') {
    return err('column-is-barline', `к колонке-черте «${columnId}» тексты не привязываются (№18)`);
  }
  if (text.length > MAX_COLUMN_TEXT_CHARS) {
    return err(
      'column-text-too-long',
      `текст колонки «${columnId}» длиннее ${MAX_COLUMN_TEXT_CHARS} символов (№24)`,
    );
  }
  const count = ref.line.texts.filter((t) => t.columnId === columnId).length;
  if (count >= MAX_COLUMN_TEXTS) {
    return err(
      'column-text-limit',
      `у колонки «${columnId}» уже ${MAX_COLUMN_TEXTS} текста — максимум (№6)`,
    );
  }
  const columnText: ColumnText = { id: gen('t-'), columnId, text };
  return ok(
    replaceLine(notebook, ref.lineIndex, {
      ...ref.line,
      texts: [...ref.line.texts, columnText],
    }),
  );
}

/**
 * Меняет содержимое текста колонки — id сохраняется (№27, №35); длина нового
 * текста ограничена MAX_COLUMN_TEXT_CHARS (№24, column-text-too-long).
 */
export function editColumnText(
  notebook: Notebook,
  lineId: string,
  textId: string,
  text: string,
): ModelResult<Notebook> {
  const lineRes = findTabLine(notebook, lineId);
  if (!lineRes.ok) {
    return lineRes;
  }
  const { line, index } = lineRes.value;
  const has = line.texts.some((t) => t.id === textId);
  if (!has) {
    return err('text-not-found', `текст «${textId}» не найден в таб-строке «${lineId}»`);
  }
  if (text.length > MAX_COLUMN_TEXT_CHARS) {
    return err(
      'column-text-too-long',
      `новый текст «${textId}» длиннее ${MAX_COLUMN_TEXT_CHARS} символов (№24)`,
    );
  }
  return ok(
    replaceLine(notebook, index, {
      ...line,
      texts: line.texts.map((t) => (t.id === textId ? { ...t, text } : t)),
    }),
  );
}

/** Убирает текст колонки (привязка удаляется, колонка остаётся). */
export function removeColumnText(
  notebook: Notebook,
  lineId: string,
  textId: string,
): ModelResult<Notebook> {
  const lineRes = findTabLine(notebook, lineId);
  if (!lineRes.ok) {
    return lineRes;
  }
  const { line, index } = lineRes.value;
  const has = line.texts.some((t) => t.id === textId);
  if (!has) {
    return err('text-not-found', `текст «${textId}» не найден в таб-строке «${lineId}»`);
  }
  return ok(
    replaceLine(notebook, index, {
      ...line,
      texts: line.texts.filter((t) => t.id !== textId),
    }),
  );
}

// ─── Текст-строки (Т2а, этап 7) ─────────────────────────────────────────────

/**
 * Правит текст текст-строки (Т2а S8): id строки сохраняется, доля ширины
 * (length) и место в полосе не трогаются. Строка адресуется по id ЧЛЕНА
 * полосы — в хранимой форме текст-строки живут только внутри полос
 * (Т2а A1: в ленте TabLine | TextBand).
 *
 * Инвариант «пустых текстов в модели нет» (№6, №27): текст обязан быть
 * непустым после trim — иначе отказ 'empty-text' до мутации, тетрадь
 * не тронута. Сам текст сохраняется как передан (модалка №27 отдаёт
 * уже trimmed-текст — та же дисциплина, что у editColumnText).
 *
 * Текст, совпавший с прежним, — валидный no-op: возвращается та же ссылка
 * тетради (precedent moveLine), конвейер не пишет фантомный шаг истории
 * (ADR-0007, решение 3). Отказы: пустой после trim — 'empty-text'; id не
 * живёт ни в одной полосе — 'line-not-found' (код каталога, прежний смысл).
 * Иммутабельно (EXECUTE, data-flow.md); id не генерируются (R6) —
 * сжигать нечего, дублировать проверки домена контроллер не должен.
 */
export function editTextLine(
  notebook: Notebook,
  lineId: string,
  text: string,
): ModelResult<Notebook> {
  if (text.trim().length === 0) {
    return err('empty-text', `новый текст строки «${lineId}» пуст после trim (№6, Т2а S8)`);
  }
  for (let i = 0; i < notebook.lines.length; i++) {
    const entry = notebook.lines[i];
    if (entry.kind !== 'text-band') {
      continue;
    }
    if (!entry.lines.some((member) => member.id === lineId)) {
      continue;
    }
    // Совпадение с прежним текстом — мутации нет (та же ссылка, ADR-0007).
    const member = entry.lines.find((m) => m.id === lineId);
    if (member !== undefined && member.text === text) {
      return ok(notebook);
    }
    const lines = entry.lines.map((m) => (m.id === lineId ? { ...m, text } : m));
    return ok(replaceLine(notebook, i, { ...entry, lines }));
  }
  return err('line-not-found', `текст-строка «${lineId}» не найдена в ленте`);
}

/**
 * Разделяет текст-строку на лево/право по половине длины (Т2а, этап 7, S5):
 * левая половина сохраняет id строки и ВЕСЬ текст (текст не режется —
 * решение автора Т2а §3), правая рождается пустой ('') и полноценной —
 * собственный id через генератор (№19), своя доля длины; её обслуживают
 * те же меню, удаление и размер, что и любую строку полосы. Строка
 * адресуется по id ЧЛЕНА полосы — в хранимой форме текст-строки живут
 * только внутри полос (Т2а A1).
 *
 * Отказы (до мутации и до генерации id — отказ не сжигает id, №19):
 * id не живёт ни как строка ленты, ни как член полосы — 'line-not-found'
 * (код каталога); id адресует таб-строку или саму полосу — 'line-not-text'
 * (сущность есть, но текст-строкой не является); в полосе уже 2 строки —
 * 'band-full' (Т2а A3: разделение доступно только строке, одинокой в
 * полосе — третьей в полосе не быть, №6); половина длины меньше минимума
 * — 'too-short-to-split' (Т2а A8, MIN_TEXT_LINE_LENGTH). Доля длины без
 * поля — вся ширина (Т2а §2), то есть 1: обе половины получают по 0.5.
 * Граница включена: ровно минимум делится (0.5 → 0.25 + 0.25 = минимум).
 * Иммутабельно (EXECUTE, data-flow.md); в полосе после разделения ровно
 * 2 строки (№6, Т2а §2), id левой и полосы не меняются (№19).
 */
export function splitTextLine(
  notebook: Notebook,
  lineId: string,
  gen: IdGenerator,
): ModelResult<Notebook> {
  for (let i = 0; i < notebook.lines.length; i++) {
    const entry = notebook.lines[i];
    if (entry.kind !== 'text-band') {
      if (entry.id === lineId) {
        return err(
          'line-not-text',
          `строка «${lineId}» — таб-строка, разделение доступно только текст-строкам (Т2а S5)`,
        );
      }
      continue;
    }
    const memberIndex = entry.lines.findIndex((member) => member.id === lineId);
    if (memberIndex === -1) {
      if (entry.id === lineId) {
        return err(
          'line-not-text',
          `строка «${lineId}» — полоса, разделение доступно только текст-строкам (Т2а S5)`,
        );
      }
      continue;
    }
    if (entry.lines.length >= MAX_TEXT_BAND_LINES) {
      return err(
        'band-full',
        `в полосе «${entry.id}» уже ${MAX_TEXT_BAND_LINES} строки — третьей не будет (Т2а A3, №6)`,
      );
    }
    const left = entry.lines[memberIndex];
    const half = (left.length ?? 1) / 2;
    if (half < MIN_TEXT_LINE_LENGTH) {
      return err(
        'too-short-to-split',
        `половина длины строки «${lineId}» (${half}) меньше минимума ${MIN_TEXT_LINE_LENGTH} (Т2а A8)`,
      );
    }
    // Все проверки пройдены — только теперь генератор выдаёт id правой (№19).
    // minRows копируется ОБОИМ членам (правка «высота = сумма» 2026-12-06):
    // рамка полосы не теряет высоту исходной строки — рендер полосы считает
    // максимум по членам, включая их сохранённые минимумы.
    const { minRows, ...leftRest } = left;
    const right: TextLine = { kind: 'text', id: gen('tx-'), text: '', length: half };
    const lines = [...entry.lines];
    lines.splice(
      memberIndex,
      1,
      { ...leftRest, length: half, ...(minRows === undefined ? {} : { minRows }) },
      { ...right, ...(minRows === undefined ? {} : { minRows }) },
    );
    return ok(replaceLine(notebook, i, { ...entry, lines }));
  }
  return err('line-not-found', `текст-строка «${lineId}» не найдена в ленте`);
}

/**
 * Объединяет соседние текст-строки в одну (Т2а, этап 7, S6; критерии автора
 * 2026-12-06). Выделение сливается, когда выполняются четыре признака:
 *
 * 1. **количество** — две или более соседних друг с другу строк;
 * 2. **тип** — только текст-строки (id таб-строки в списке — отказ
 *    'line-not-text');
 * 3. **расположение** — ровно одна из двух ориентаций:
 *    - **горизонталь** — строки одной полосы: длины любые (сумма ≤ 1),
 *      высота — по построению (члены одной полосы живут в одной рамке-
 *      полосе, отдельной высоты у члена нет — проверять нечего);
 *    - **вертикаль** — строки разных полос **одной длины** (доли совпадают
 *      в пределах MERGE_LENGTH_EPS — невидимая разница долей не отказ),
 *      высота любая (минимум высоты хранится с 2026-12-06: minRows,
 *      ревизия №23 — при объединении пишется сумма эффективных высот);
 * 4. **выравнивание** — выделение лежит либо на одной горизонтали (одна
 *    полоса), либо на одной вертикали: у всех строк вертикального набора
 *    одинаковый отступ внутри своих полос (сумма долей членов слева).
 *    Расположение «углом» (набор занимает 2+ колонки) — отказ.
 *
 * Итог: тексты склеиваются через '\n' в порядке документа (верх→низ,
 * лево→право; порядок списка lineIds не важен — детерминизм, №14);
 * пустые тексты склейку пропускают — фантомных пустых абзацев нет
 * (исправление 2026-12-27: правая половина после splitTextLine пуста,
 * безусловная склейка рождала хвостовой '\n' — лишнюю видимую пустую
 * строку переноса в рамке и фантом в сохранённом тексте);
 * результат — на месте верхней/левой строки (id сохранены, №19);
 * горизонталь — длина = сумме долей; вертикаль — длина = общей доле
 * набора (раньше брался максимум — критерий «одной длины» 2026-12-06).
 * Доля 1 — каноническая форма без поля length (Т2а §2).
 *
 * Полосы вертикального набора, потерявшие все строки, уходят из ленты;
 * выжившие рядом члены (напр. левая половина полосы, чья правая половина
 * слилась по вертикали) остаются в своих полосах и сдвигаются влево —
 * офсет члена выводится из долей соседей слева (layoutNotebook), хранимого
 * офсета нет. Вертикально сливаются и члены полос (напр. правые половины
 * двух пар): офсет и доля совпадают — колонка одна.
 *
 * Отказы ДО мутации: структурные (меньше двух id, дубли, неизвестный id,
 * id полосы, сумма длин пары больше всей ширины) — 'lines-not-mergeable';
 * тип — 'line-not-text'; соседство — 'merge-not-adjacent' (полосы не
 * подряд); выравнивание — 'merge-not-aligned' (угол/разные колонки);
 * длина — 'merge-length-mismatch' (вертикаль, доли расходятся сверх
 * MERGE_LENGTH_EPS). Иммутабельно (EXECUTE, data-flow.md); id не
 * генерируются вовсе — gen не принимается, сжигать нечего (№19, R6).
 *
 * Высота результата (правка «высота вертикального объединения = сумма»,
 * 2026-12-06, ревизия №23): вертикаль — minRows = СУММЕ эффективных высот
 * членов (max(строки переноса контента, minRows члена)); горизонталь —
 * максимуму (одна рамка-полоса, высота по самому высокому члену).
 * Строки переноса контента приносит ВЫЗЫВАЮЩИЙ (memberRows: id → число
 * строк, измерено UI-слоем своим measurer'ом — домен текст не измеряет,
 * R1); без карты каждый член считается высотой min 1. minRows 1 —
 * каноническая форма без поля. Значение memberRows: целое ≥ 1, иначе
 * 'invalid-notebook' (мутации нет).
 */
/** Невидимая разница долей (доля/офсет): шире — видна глазом, меньше — шум float. */
const MERGE_LENGTH_EPS = 1e-6;

export function mergeTextLines(
  notebook: Notebook,
  lineIds: readonly string[],
  memberRows?: Readonly<Record<string, number>>,
): ModelResult<Notebook> {
  const refuse = (reason: string): ModelErr =>
    err('lines-not-mergeable', `объединение строк невозможно: ${reason} (Т2а S6, A5)`);
  if (lineIds.length < 2) {
    return refuse('меньше двух строк');
  }
  if (memberRows !== undefined) {
    for (const [lineId, rows] of Object.entries(memberRows)) {
      if (!Number.isInteger(rows) || rows < 1) {
        return err(
          'invalid-notebook',
          `mergeTextLines: строки переноса у «${lineId}» — целое ≥ 1, получено ${String(rows)}`,
        );
      }
    }
  }
  // Эффективная высота члена в строках: max(измеренные UI строки переноса,
  // сохранённый минимум). Не измерено — min 1 (R1; пустая строка — одна
  // пустая строка переноса).
  const effectiveRows = (member: TextLine): number =>
    Math.max(memberRows?.[member.id] ?? 1, member.minRows ?? 1);
  const requested = new Set(lineIds);
  if (requested.size !== lineIds.length) {
    return refuse('список содержит дубли id');
  }
  // Резолв всех id ДО мутации: каждый обязан быть членом текст-полосы
  // (Т2а A1); id таб-строки — отказ типа (критерий 2), id полосы и
  // неизвестные — структурный отказ.
  const hits: {
    bandIndex: number;
    band: TextBand;
    member: TextLine;
    memberIndex: number;
  }[] = [];
  for (let bandIndex = 0; bandIndex < notebook.lines.length; bandIndex++) {
    const entry = notebook.lines[bandIndex];
    if (entry.kind !== 'text-band') {
      if (requested.has(entry.id)) {
        return err(
          'line-not-text',
          `«${entry.id}» — таб-строка, объединяются только текст-строки (Т2а S6, критерий 2)`,
        );
      }
      continue;
    }
    if (requested.has(entry.id)) {
      return refuse(`«${entry.id}» — полоса, объединяются строки-члены`);
    }
    for (let memberIndex = 0; memberIndex < entry.lines.length; memberIndex++) {
      const member = entry.lines[memberIndex];
      if (requested.has(member.id)) {
        hits.push({ bandIndex, band: entry, member, memberIndex });
      }
    }
  }
  if (hits.length !== requested.size) {
    return refuse('часть списка не живёт в ленте');
  }
  const memberLength = (member: TextLine): number => member.length ?? 1;
  if (new Set(hits.map((h) => h.bandIndex)).size === 1) {
    // Горизонталь (критерий 3а): строки одной полосы — в полосе максимум
    // 2 строки (№6), поэтому два разных члена одной полосы и есть вся
    // полоса. Длины любые (критерий 3а); высоты членов совпадают по
    // построению — одна рамка-полоса (отдельной высоты у члена нет).
    if (hits.length !== 2) {
      return refuse('в одной полосе объединяется ровно пара');
    }
    const { bandIndex, band, member: left } = hits[0];
    const right = hits[1].member;
    const sum = memberLength(left) + memberLength(right);
    if (sum > 1) {
      return refuse('сумма длин пары больше всей ширины');
    }
    // Минимум строк — максимум эффективных высот членов (одна рамка-полоса:
    // высота полосы и так по самому высокому члену, минимум не должен
    // потеряться при последующих правках текста).
    const minRows = Math.max(effectiveRows(left), effectiveRows(right));
    // Фантомный '\n' (исправление 2026-12-27): splitTextLine отдаёт весь
    // текст левой половине, правая рождается с text: '' — безусловная
    // склейка через '\n' оставляла хвостовой пустой абзац: wrapTextLine
    // считает пустой абзац видимой пустой строкой переноса (рамка растёт
    // на строку), а фантом сохранялся в тексте (JSON, модалка правки).
    // Склеиваем только непустые тексты; оба пусты — пустая строка.
    const texts = [left.text, right.text].filter((t) => t !== '');
    const merged: TextLine = {
      kind: 'text',
      id: left.id, // левая сохраняет id (№19)
      text: texts.join('\n'),
      ...(sum === 1 ? {} : { length: sum }),
      ...(minRows === 1 ? {} : { minRows }),
      // Офсет левой сохраняется (правка «удаление без сдвига»): результат
      // остаётся в своей колонке, у правого члена офсета нет — он «справа».
      ...(left.offset === undefined ? {} : { offset: left.offset }),
    };
    const lines = band.lines
      .map((m) => (m.id === left.id ? merged : m))
      .filter((m) => m.id !== right.id);
    return ok(replaceLine(notebook, bandIndex, { ...band, lines }));
  }
  // Вертикаль (критерии 3б и 4): строки разных полос, подряд в ленте,
  // одной колонки (одинаковый офсет — сумма долей членов слева) и одной
  // длины; высота любая (модель её не хранит, №23). «Угол» — набор из 2+
  // колонок — отсекается проверкой офсета (критерий 4).
  const ordered = [...hits].sort(
    (a, b) => a.bandIndex - b.bandIndex || a.memberIndex - b.memberIndex,
  );
  for (let k = 1; k < ordered.length; k++) {
    // Зазор 0 — два члена одной полосы («угол», его отсечёт колонка),
    // зазор 1 — соседние полосы; всё прочее — разрыв набора.
    const gap = ordered[k].bandIndex - ordered[k - 1].bandIndex;
    if (gap !== 0 && gap !== 1) {
      return err(
        'merge-not-adjacent',
        `полосы «${ordered[k - 1].band.id}» и «${ordered[k].band.id}» не подряд в ленте (Т2а S6, критерий 1)`,
      );
    }
  }
  const columnOffset = (hit: (typeof hits)[number]): number =>
    // Явный офсет (правка «удаление без сдвига») приоритетнее упаковки:
    // удаление левого соседа не меняет колонку выжившего.
    hit.member.offset ??
    hit.band.lines.slice(0, hit.memberIndex).reduce((sum, m) => sum + memberLength(m), 0);
  const offset = columnOffset(ordered[0]);
  for (const hit of ordered.slice(1)) {
    if (Math.abs(columnOffset(hit) - offset) > MERGE_LENGTH_EPS) {
      return err(
        'merge-not-aligned',
        `строки на разных вертикалях (офсеты ${String(offset)} и ${String(columnOffset(hit))}) — «углом» объединять нельзя (Т2а S6, критерий 4)`,
      );
    }
  }
  const length = memberLength(ordered[0].member);
  for (const hit of ordered.slice(1)) {
    if (Math.abs(memberLength(hit.member) - length) > MERGE_LENGTH_EPS) {
      return err(
        'merge-length-mismatch',
        `по вертикали объединяются строки одной длины: ${String(length)} и ${String(memberLength(hit.member))} (Т2а S6, критерий 3б)`,
      );
    }
  }
  const top = ordered[0];
  // Высота = СУММА эффективных высот членов (правка «высота = сумма»
  // 2026-12-06): даже если контента в итоге меньше, минимум хранится и
  // рамка не сжимается последующими правками текста (рендер: max(перенос,
  // minRows)).
  const minRows = ordered.reduce((sum, h) => sum + effectiveRows(h.member), 0);
  const merged: TextLine = {
    kind: 'text',
    id: top.member.id, // верхняя сохраняет id (№19)
    text: ordered.map((h) => h.member.text).join('\n'),
    ...(length === 1 ? {} : { length }),
    ...(minRows === 1 ? {} : { minRows }),
    // Офсет верхней сохраняется (правка «удаление без сдвига»): колонка
    // набора не меняется — объединённая строка остаётся на своей вертикали.
    ...(top.member.offset === undefined ? {} : { offset: top.member.offset }),
  };
  // В вертикальном наборе у каждой полосы ровно один выбранный член:
  // два члена одной полосы сидят на разных колонках — их отсёк
  // 'merge-not-aligned'. Верхняя полоса получает объединённую строку
  // вместо выбранной; соседи не тронуты.
  const mergedBand: TextBand = {
    ...top.band,
    lines: top.band.lines.map((m) => (m.id === top.member.id ? merged : m)),
  };
  const mergedBandIndexes = new Set(ordered.map((h) => h.bandIndex));
  const lines: RibbonLine[] = [];
  for (let i = 0; i < notebook.lines.length; i++) {
    if (i === top.bandIndex) {
      lines.push(mergedBand);
      continue;
    }
    if (!mergedBandIndexes.has(i)) {
      lines.push(notebook.lines[i]);
      continue;
    }
    // Полоса набора ниже верхней: выжившие члены остаются, полоса без
    // членов уходит из ленты (высоту пустой рамке держать не о чем).
    const band = notebook.lines[i] as TextBand;
    const survivors = band.lines.filter((m) => !requested.has(m.id));
    if (survivors.length > 0) {
      lines.push({ ...band, lines: survivors });
    }
  }
  return ok({ ...notebook, lines });
}

// ─── Размер текст-строки (Т2а, этап 7, S7) ──────────────────────────────────

/**
 * Вход резолвера «палец → доля длины» (Т2а S7, A8): позиция вертикального
 * ребра пунктирной рамки под пальцем, левый край сегмента своей строки
 * (ось набора + доли соседей слева), ширина полной доли (= 1) в px и доля
 * соседа справа, если он есть. Чистая функция: px на входе — готовые
 * координаты плана (№14), темы и инфраструктуры здесь нет (R1); клампы
 * калибруются константой MIN_TEXT_LINE_LENGTH (types.ts) — направление
 * импорта «домен → тема» легально (R3), «тема → домен» запрещено.
 */
export interface TextLineResizeInput {
  /** Позиция вертикального ребра рамки под пальцем, px документа. */
  readonly edgeXPx: number;
  /** Левый край сегмента своей строки (ось + доли соседей слева), px. */
  readonly lineStartPx: number;
  /** Ширина полной доли (доля = 1) — ширина полосы документа, px. */
  readonly bandWidthPx: number;
  /** Доля соседа справа (полосы из 2 строк); нет соседа — поле нет. */
  readonly neighborLength?: number;
  /**
   * Ось набора полосы (левый край полной доли), px документа; нет — 0
   * (text-only тетрадь, тесты). Кламп «край документа» считает офсет строки
   * от оси: lineStartPx измеряется от левого края документа (ось + доли
   * соседей), поэтому без оси кламп завышает офсет на axis/bandWidth.
   */
  readonly axisXPx?: number;
}

/**
 * Резолвер «позиция ребра → доля длины» (Т2а S7): сырая доля =
 * (edgeXPx − lineStartPx) / bandWidthPx, зажатая клампами A8:
 *
 * - **минимум A8** — не ниже MIN_TEXT_LINE_LENGTH (доля);
 * - **край документа** — правая кромка самой строки упирается в край:
 *   максимум доли — 1 − офсет строки, офсет = (lineStartPx − axisXPx) /
 *   bandWidthPx (lineStartPx измеряется от левого края документа — ось
 *   вычитается). Зеркальная ревизия 2026-12-12 («правая скользящая
 *   не уезжает за правый край»): раньше без соседа максимум был абсолютной
 *   1 — строка с офсетом (пережилец удаления, последняя «скользящая»
 *   в полосе с суммой < 1) растягивалась за край (офсет + длина > 1);
 * - **сосед** — у строки пары справа есть сосед: он скользит с сохранением
 *   своей длины (A4), поэтому максимум также не выше 1 − neighborLength
 *   (упор правого края соседа в край документа); при ненулевом офсете
 *   работает сильнейший из двух клампов (min).
 *
 * Тотальная по входам: вырожденные значения (не числа, bandWidthPx ≤ 0)
 * дают минимум — вызывающая сторона не может выбить из резолвера долю вне
 * [MIN_TEXT_LINE_LENGTH, максимум], поэтому интент на отпускании всегда
 * проходит валидацию домена (resizeTextLine) без кламп-отказа.
 */
export function resolveTextLineResizeShare(input: TextLineResizeInput): number {
  const { edgeXPx, lineStartPx, bandWidthPx, neighborLength } = input;
  if (
    !Number.isFinite(edgeXPx) ||
    !Number.isFinite(lineStartPx) ||
    !Number.isFinite(bandWidthPx) ||
    bandWidthPx <= 0
  ) {
    return MIN_TEXT_LINE_LENGTH;
  }
  const rawShare = (edgeXPx - lineStartPx) / bandWidthPx;
  if (!Number.isFinite(rawShare)) {
    return MIN_TEXT_LINE_LENGTH;
  }
  // Кламп края документа (зеркальная ревизия 2026-12-12): максимум доли —
  // 1 − офсет строки: правая кромка самой строки упирается в край. Офсет —
  // ОТ ОСИ НАБОРА: lineStartPx измеряется от левого края документа
  // («ось + доли соседей слева», см. TextLineResizeInput), делить на ширину
  // полосы его можно только после вычитания оси — иначе кламп завышает
  // офсет на axis/bandWidth и запрещает рост строки (регрессия зеркального
  // драга 2026-12-13, поймана на эмуляторе). С соседом также кламп A4
  // (1 − neighborLength, упор края соседа в край) — сильнейший из двух.
  // lineStartPx и bandWidthPx проверены выше на конечность, bandWidthPx > 0.
  const axisXPx = Number.isFinite(input.axisXPx) ? (input.axisXPx as number) : 0;
  const offsetShare = Math.max(0, (lineStartPx - axisXPx) / bandWidthPx);
  const offsetMax = Math.max(0, 1 - offsetShare);
  const maxLength =
    neighborLength !== undefined && Number.isFinite(neighborLength)
      ? Math.min(offsetMax, Math.max(0, 1 - neighborLength))
      : offsetMax;
  return Math.max(MIN_TEXT_LINE_LENGTH, Math.min(rawShare, maxLength));
}

/**
 * Доля длины соседа текст-строки СПРАВА в её полосе (Т2а S7, вход резолвера
 * «сосед»): строка-член полосы — доля следующего члена (без поля = вся
 * ширина, 1); последний член или строка вне полос — null (соседа нет,
 * кламп — только край документа). Цель — сборка входа резолвера экраном:
 * домен — единственный источник правила «что считать соседом».
 */
export function textLineNeighborLength(notebook: Notebook, lineId: string): number | null {
  for (const entry of notebook.lines) {
    if (entry.kind !== 'text-band') {
      continue;
    }
    const index = entry.lines.findIndex((member) => member.id === lineId);
    if (index === -1) {
      continue;
    }
    const next = entry.lines[index + 1];
    return next === undefined ? null : (next.length ?? 1);
  }
  return null;
}

/**
 * Меняет длину текст-строки — доля ширины документа (Т2а, этап 7, S7, §2):
 * commit драга вертикального ребра рамки, один интент = один шаг истории.
 * Соседей мутация не трогает: у пары правая скользит с сохранением своей
 * длины (A4) — её сдвиг чисто рендерный (сегменты полосы собираются по
 * долям слева направо), в модели позиций нет (№23). Отступ слева не
 * вводится (A2): строка начинается у оси или вплотную к левому соседу.
 *
 * Отказы (до мутации; gen не нужен — нового id нет, сжигать нечего, №19):
 * id не найден — 'line-not-found'; id адресует таб-строку или саму полосу —
 * 'line-not-text'; длина вне [MIN_TEXT_LINE_LENGTH, 1]; офсет строки с её
 * новой длиной выходит за 1 (зеркальный кламп 2026-12-12 — строка без
 * правого соседа: пережилец удаления, последняя «скользящая» при сумме
 * долей < 1); (у члена пары) сумма с соседом правее выходит за 1 —
 * 'invalid-length' (клампы резолвера те же: UI не может получить отказ
 * валидными входами — защита протокола).
 * Длина без изменений — no-op: та же ссылка тетради (ADR-0007, решение 3),
 * конвейер не пишет историю и карман. Длина 1 пишется канонично — БЕЗ поля
 * length («нет поля = вся ширина», §2; та же конвенция у mergeTextLines):
 * JSON и undo/redo без ключей-призраков. Иммутабельно (EXECUTE,
 * data-flow.md); id строки, полосы и соседей не меняются (№19).
 */
export function resizeTextLine(
  notebook: Notebook,
  lineId: string,
  length: number,
): ModelResult<Notebook> {
  if (!Number.isFinite(length) || length < MIN_TEXT_LINE_LENGTH || length > 1) {
    return err(
      'invalid-length',
      `длина ${String(length)} вне диапазона ${MIN_TEXT_LINE_LENGTH}–1 (Т2а A8, §2)`,
    );
  }
  for (let i = 0; i < notebook.lines.length; i++) {
    const entry = notebook.lines[i];
    if (entry.kind !== 'text-band') {
      if (entry.id === lineId) {
        return err(
          'line-not-text',
          `строка «${lineId}» — таб-строка, размер доступен только текст-строкам (Т2а S7)`,
        );
      }
      continue;
    }
    const memberIndex = entry.lines.findIndex((member) => member.id === lineId);
    if (memberIndex === -1) {
      if (entry.id === lineId) {
        return err(
          'line-not-text',
          `строка «${lineId}» — полоса, размер доступен только текст-строкам (Т2а S7)`,
        );
      }
      continue;
    }
    const member = entry.lines[memberIndex];
    // Зеркальный кламп края (ревизия 2026-12-12 «правая скользящая не
    // уезжает за правый край»): офсет + длина самой строки не выходит за 1.
    // Эффективный офсет = явный офсет члена, иначе упаковка вплотную за
    // предыдущими (та же арифметика, что в плане: offset ?? accShare).
    // Без этого строка без правого соседа (пережилец удаления, последняя
    // «скользящая» в полосе с суммой долей < 1) растягивалась за край
    // документа: рендер резал сегмент клампом, модель молча портилась.
    let packedStart = 0;
    for (let j = 0; j < memberIndex; j++) {
      const prev = entry.lines[j];
      packedStart = Math.max(packedStart, (prev.offset ?? packedStart) + (prev.length ?? 1));
    }
    const selfStart = member.offset ?? packedStart;
    if (selfStart + length > 1 + MERGE_LENGTH_EPS) {
      return err(
        'invalid-length',
        `офсет «${lineId}» (${selfStart}) + длина (${length}) выходит за край документа (Т2а A2)`,
      );
    }
    const next = entry.lines[memberIndex + 1];
    if (next !== undefined && length + (next.length ?? 1) > 1) {
      return err(
        'invalid-length',
        `длина «${lineId}» (${length}) с соседом (${next.length ?? 1}) выходит за край документа (Т2а A4)`,
      );
    }
    if ((member.length ?? 1) === length) {
      return ok(notebook); // No-op: та же ссылка — истории и кармана нет.
    }
    // Длина 1 — каноничная форма без поля length (§2, как у mergeTextLines).
    const resized: TextLine =
      length === 1 ? { kind: 'text', id: member.id, text: member.text } : { ...member, length };
    const lines = [...entry.lines];
    lines[memberIndex] = resized;
    return ok(replaceLine(notebook, i, { ...entry, lines }));
  }
  return err('line-not-found', `текст-строка «${lineId}» не найдена в ленте`);
}

// ─── Валидация всего агрегата (№34: контракт юнит-тестов этапа 2) ───────────

/**
 * Проверяет инварианты тетради целиком (сводка валидации notebook-model.md):
 * fret 0–24; одна нота на струну в колонке; ≤ 3 текстов на колонку; длина
 * текста колонки ≤ MAX_COLUMN_TEXT_CHARS (№24); черта без нот и текстов;
 * привязка текстов по существующему columnId; уникальность и наличие id
 * (№19, включая id полос и их строк); version/name/albumId у корня (№22,
 * №29, №30); полоса — 1..2 текст-строки с длиной 0..1 (Т2а, №6).
 * Возвращает ok(true) либо invalid-notebook со списком всех нарушений.
 */
export function validateNotebook(notebook: Notebook): ModelResult<true> {
  const violations: string[] = [];

  if (typeof notebook.version !== 'number') {
    violations.push('version не число (№22)');
  }
  if (typeof notebook.id !== 'string' || notebook.id === '') {
    violations.push('id тетради пуст/не строка (№29)');
  }
  if (typeof notebook.name !== 'string') {
    violations.push('name не строка (№29)');
  }
  if (notebook.albumId !== null && typeof notebook.albumId !== 'string') {
    violations.push('albumId не строка и не null (№30)');
  }

  const seenIds = new Set<string>([notebook.id]);
  const checkId = (id: string, what: string): void => {
    if (typeof id !== 'string' || id === '') {
      violations.push(`${what} без id (№19)`);
      return;
    }
    if (seenIds.has(id)) {
      violations.push(`id «${id}» дублируется (№19)`);
      return;
    }
    seenIds.add(id);
  };

  if (!Array.isArray(notebook.lines)) {
    violations.push('lines не массив (№6)');
    return err('invalid-notebook', violations.join('; '));
  }

  for (const line of notebook.lines) {
    if (typeof line !== 'object' || line === null) {
      violations.push('строка не объект (№6)');
      continue;
    }
    if (line.kind === 'tab') {
      // Таб-строка.
      checkId(line.id, 'таб-строка');
      if (!Array.isArray(line.tuning) || line.tuning.length === 0) {
        violations.push(`таб-строка «${line.id}»: строй пуст (№2)`);
      } else if (!line.tuning.every((midi: number) => Number.isInteger(midi))) {
        violations.push(`таб-строка «${line.id}»: строй — элемент не число (№2)`);
      }
      if (!Array.isArray(line.columns)) {
        violations.push(`таб-строка «${line.id}»: columns не массив (№20)`);
        continue;
      }
      for (const column of line.columns) {
        if (typeof column !== 'object' || column === null) {
          violations.push(`таб-строка «${line.id}»: колонка не объект (№20)`);
          continue;
        }
        checkId(column.id, 'колонка');
        if (column.kind !== 'content' && column.kind !== 'barline') {
          violations.push(`колонка «${column.id}»: вид не content/barline (№18)`);
          continue;
        }
        if (!Array.isArray(column.notes)) {
          violations.push(`колонка «${column.id}»: notes не массив (№20)`);
          continue;
        }
        const notes = column.notes;
        const stringsSeen = new Set<number>();
        for (const note of notes) {
          if (typeof note !== 'object' || note === null) {
            violations.push(`колонка «${column.id}»: нота не объект (№20)`);
            continue;
          }
          checkId(note.id, 'нота');
          if (!Number.isInteger(note.fret) || note.fret < MIN_FRET || note.fret > MAX_FRET) {
            violations.push(`нота «${note.id}»: лад вне 0–${MAX_FRET} (№3)`);
          }
          if (stringsSeen.has(note.stringIndex)) {
            violations.push(`колонка «${column.id}»: две ноты на струне ${note.stringIndex} (№20)`);
          }
          stringsSeen.add(note.stringIndex);
          if (note.stringIndex < 0 || note.stringIndex >= line.tuning.length) {
            violations.push(`нота «${note.id}»: струна вне строя (${note.stringIndex}, №20)`);
          }
          if (typeof note.duration !== 'string' || note.duration === '') {
            violations.push(`нота «${note.id}»: нет duration (№4)`);
          }
        }
        if (column.kind === 'barline') {
          if (notes.length > 0) {
            violations.push(`колонка-черта «${column.id}» содержит ноты (№18)`);
          }
        }
      }
      if (!Array.isArray(line.texts)) {
        violations.push(`таб-строка «${line.id}»: texts не массив (№19)`);
      } else {
        const perColumn = new Map<string, number>();
        for (const text of line.texts) {
          if (typeof text !== 'object' || text === null) {
            violations.push(`таб-строка «${line.id}»: текст колонки не объект (№19)`);
            continue;
          }
          checkId(text.id, 'текст колонки');
          if (typeof text.text !== 'string') {
            violations.push(`текст «${text.id}»: text не строка (№24)`);
          } else if (text.text.length > MAX_COLUMN_TEXT_CHARS) {
            violations.push(
              `текст «${text.id}»: ${text.text.length} символов > ${MAX_COLUMN_TEXT_CHARS} (№24)`,
            );
          }
          const column = line.columns.find(
            (c: unknown): c is Column =>
              typeof c === 'object' && c !== null && (c as { id?: unknown }).id === text.columnId,
          );
          if (!column) {
            violations.push(`текст «${text.id}»: columnId «${text.columnId}» не существует (№19)`);
            continue;
          }
          if (column.kind === 'barline') {
            violations.push(`текст «${text.id}» привязан к черте «${column.id}» (№18)`);
          }
          const count = (perColumn.get(text.columnId) ?? 0) + 1;
          perColumn.set(text.columnId, count);
          if (count > MAX_COLUMN_TEXTS) {
            violations.push(`колонка «${text.columnId}»: больше ${MAX_COLUMN_TEXTS} текстов (№6)`);
          }
        }
      }
    } else if (line.kind === 'text-band') {
      // Полоса текст-строк (Т2а §2): 1..2 строки, члены — только текст-строки
      // (полосы с таб-строками не смешиваются, №6), длина члена — доля 0..1
      // (нет поля = вся ширина).
      checkId(line.id, 'полоса');
      if (!Array.isArray(line.lines)) {
        violations.push(`полоса «${line.id}»: lines не массив (№6)`);
      } else {
        if (line.lines.length < 1) {
          violations.push(`полоса «${line.id}»: нет строк — в полосе 1..2 (№6, Т2а)`);
        }
        if (line.lines.length > MAX_TEXT_BAND_LINES) {
          violations.push(
            `полоса «${line.id}»: ${line.lines.length} строк — больше ${MAX_TEXT_BAND_LINES} (№6, Т2а)`,
          );
        }
        for (const member of line.lines) {
          if (typeof member !== 'object' || member === null) {
            violations.push(`полоса «${line.id}»: строка полосы не объект (№6)`);
            continue;
          }
          if (member.kind !== 'text') {
            violations.push(
              `полоса «${line.id}»: в полосе не текст-строка (вид «${member.kind}», №6)`,
            );
            continue;
          }
          checkId(member.id, 'строка полосы');
          if (typeof member.text !== 'string') {
            violations.push(`текст-строка «${member.id}»: text не строка (№6)`);
          }
          if (member.length !== undefined) {
            if (
              typeof member.length !== 'number' ||
              !Number.isFinite(member.length) ||
              member.length < 0 ||
              member.length > 1
            ) {
              violations.push(`текст-строка «${member.id}»: длина вне 0..1 (Т2а)`);
            }
          }
        }
      }
    } else {
      violations.push(
        `строка «${String((line as { id?: string }).id)}»: неизвестный вид строки (№6)`,
      );
    }
  }

  if (violations.length > 0) {
    return err('invalid-notebook', violations.join('; '));
  }
  return ok(true);
}
