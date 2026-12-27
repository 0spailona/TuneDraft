// Детерминированный план отрисовки тетради (этап 4 дорожной карты, КАРТА §3):
// декларативные примитивы (линии струн, цифры лада, тактовые черты, стопки
// текстов колонок, ключи, перенесённые текст-строки, метки ручек текст-строк
// №36, пунктирные рамки полос строк — ТЗ этапа 7 Т1, подсветка выделения №40)
// с px-координатами, зоны тапов (№5, №35) и общая высота документа. Спека:
// docs/specs/domains/rendering/README.md (Invariants, Flow) и
// docs/specs/domains/layout-engine.md (Core Types — вход плана).
//
// Рендеринг не считает геометрию сам (№14): план — тонкий перевод словаря
// layout-движка (символы, ADR-0004) в пиксели умножением на advancePx, плюс
// собственные заботы рендерера: перенос текст-строк пропорциональным шрифтом
// (№6, ADR-0004 п. 4) через инъекцию measurer и раскладка готового контента
// по странице — таб-системы сдвигаются единым центрированным блоком, документ
// начинается с верхнего отступа темы (остаток полосы — поля рендерера, №23;
// «тетрадь», №7). План ничего не рисует и
// ничего не знает о Skia/HTML: потребители (Skia-рендер экрана, HTML→PDF, превью)
// обходят примитивы и рисуют каждый своим способом (№14, №23).
//
// Слой Infrastructure (rendering): импортирует Domain вниз по слоям (R1–R3),
// без entry-файлов (R4-симметрия, eslint); детерминированная функция
// (модель, layout, опции) — повторный вызов даёт идентичный план (№14).
// Ошибки здесь — дефекты контракта «layout построен из этой же модели», а не
// доменные отказы: движок тотален на валидной модели (measure.ts, emit.ts).

import type { Column, EntityId, Notebook, TabLine, TextLine } from '../../domain/tabulature/types';
import { layoutNotebook, TEXT_ROW_SPACING_CHARS } from '../../domain/layout-engine';
import type { LaidOutSystem, NotebookLayout, TabLineLayout } from '../../domain/layout-engine';
import { theme, type Theme } from './theme';

/**
 * Измеритель пропорционального шрифта (№32, theme.fonts.textLine): инъекция,
 * разрывающая зависимость плана от платформы. Потребитель (Skia-рендер экрана,
 * HTML→PDF) измеряет своим шрифтом текст-строк; тесты подставляют детерминированный
 * фейк (например, 10 px на символ).
 */
export interface TextLineMeasurer {
  /** Ширина строки текста в px при шрифте текст-строк темы (№32, ADR-0004 п. 4). */
  measureTextWidthPx(text: string): number;
}

/**
 * Окно отрисовки (№28): срез строк ленты — видимые строки плюс резервный запас.
 * Индексы — абсолютные номера строк ленты (0 — первая), включительно с обеих
 * границ; выход за пределы ленты обрезается. Окно режет только ПРИМИТИВЫ:
 * y-координаты остаются абсолютными координатами документа, а heightPx плана —
 * полной высотой документа (размер скролла считается по всему документу, №28).
 */
export interface DrawWindow {
  /** Индекс первой строки ленты окна (включительно). */
  readonly firstRow: number;
  /** Индекс последней строки ленты окна (включительно). */
  readonly lastRow: number;
}

/** Линия струны системы (№2): горизонталь во всю ширину полосы системы (№20). */
export interface StringLinePrimitive {
  readonly kind: 'stringLine';
  readonly lineId: EntityId;
  readonly systemIndex: number;
  /** Индекс модельной струны: 0 — нижняя (E1 в v1, №2; низкая струна — внизу). */
  readonly stringIndex: number;
  /** Левый край линии: левый резерв полосы (метки строя, №2) + сдвиг центрирования (№23). */
  readonly xPx: number;
  /** y линии струны: верх системы + stringYChars[count−1−stringIndex] · advance (№2). */
  readonly yPx: number;
  /** Ширина полосы системы: widthChars системы из layout · advance (№20). */
  readonly widthPx: number;
}

/**
 * Метка строя струны (№2): имя ноты струны из tuning модели, рисуется слева
 * от начала линий струн — в резерве бывшего ключа (№36). xPx — ПРАВЫЙ якорь
 * метки (начало полосы системы минус зазор темы): рендерер прижимает текст
 * правым краем к якорю, план ширину текста не измеряет. y — линия струны.
 */
export interface TuningLabelPrimitive {
  readonly kind: 'tuningLabel';
  readonly lineId: EntityId;
  readonly systemIndex: number;
  readonly stringIndex: number;
  /** Имя ноты строя без октавы: E, A, D, G (соль-диез — «G#»). */
  readonly text: string;
  /** Правый якорь метки: x начала струн − tuningLabelGapPx. */
  readonly xPx: number;
  /** y линии струны: тот же перевод символов движка, что у stringLine (№32). */
  readonly yPx: number;
}

/**
 * Цифра лада (№3, №19): лежит на пересечении своей струны и колонки —
 * x = сдвиг центрирования (№23) + центр ячейки (xChars + widthChars/2) · advance,
 * y = stringYChars · advance (цифра рисуется по центру линии струны). kind черты
 * не имеет: в черте нот нет (№18).
 */
export interface FretDigitPrimitive {
  readonly kind: 'fretDigit';
  readonly lineId: EntityId;
  readonly columnId: EntityId;
  readonly noteId: EntityId;
  readonly systemIndex: number;
  readonly stringIndex: number;
  /** Лад 0–24; рендерер рисует его текстом (моноширинный шрифт цифр, №32). */
  readonly fret: number;
  readonly xPx: number;
  readonly yPx: number;
}

/**
 * Тактовая черта (№18, №36): вертикаль через все струны системы, по центру
 * своей колонки-черты. kind колонки берётся из модели по columnId: в layout-словаре
 * (LaidOutColumn) вида колонки нет — план сверяется с моделью напрямую.
 */
export interface BarlinePrimitive {
  readonly kind: 'barline';
  readonly lineId: EntityId;
  readonly columnId: EntityId;
  readonly systemIndex: number;
  /** x вертикали: центр колонки-черты + единый сдвиг центрирования (№23). */
  readonly xPx: number;
  /** Верх вертикали: линия верхней струны системы. */
  readonly yTopPx: number;
  /** Низ вертикали: линия нижней струны системы. */
  readonly yBottomPx: number;
}

/**
 * Текст колонки (№24, №35): едет под таб-строкой вместе со своей колонкой —
 * x = x колонки-владельца (из layout, №24) + сдвиг центрирования (№23),
 * y — своя строка общей стопки системы.
 */
export interface ColumnTextPrimitive {
  readonly kind: 'columnText';
  readonly lineId: EntityId;
  readonly columnId: EntityId;
  readonly textId: EntityId;
  /** Текст из модели без изменений (движок и план его не режут, №24). */
  readonly text: string;
  readonly xPx: number;
  /** y строки стопки: верх системы + yChars из layout · advance (№24). */
  readonly yPx: number;
}

/**
 * Строка перенесённого текста текст-строки (№6): текст-строка не привязана к
 * нотам и колонкам (№6, №35), её перенос — забота рендерера (ADR-0004 п. 4),
 * выполняется здесь пропорциональным шрифтом темы через measurer (№32).
 */
export interface TextRowPrimitive {
  readonly kind: 'textRow';
  readonly lineId: EntityId;
  /** Номер строки переноса внутри текст-строки: 0, 1, 2… */
  readonly rowIndex: number;
  /** Текст строки переноса — слова, склеенные одинарными пробелами. */
  readonly text: string;
  /**
   * x строки: центрирование по своей измеренной ширине внутри оси набора —
   * contentInsetPx + max(0, (innerWidthPx − ширина строки)/2); строка на
   * всю ось и перепуск (слово шире оси, ADR-0004 п. 3) остаются у левого
   * края оси. Ось симметрична в документе по построению — это всегда и
   * центрирование по ширине документа.
   */
  readonly xPx: number;
  /**
   * y строки: верх текст-строки + theme.textLinePaddingPx (вертикальный отступ,
   * №32) + rowIndex · theme.fonts.textLine.lineHeight. Отступ держит первую
   * строку переноса на расстоянии от контента предыдущей строки ленты.
   */
  readonly yPx: number;
}

/**
 * Пунктирная рамка полосы строки (ТЗ этапа 7, Т1): аффорданс области драга в
 * правке — прямоугольник полосы (система таб-строки или текст-строка целиком).
 * ЦЕНТРАЛЬНЫЙ БЛОК (термин продукта, ревизия Т1 №2): рамки всех строк — это
 * ширина таб-строки (полоса «резерв меток строя + струны»), обнесённая
 * theme.rowFrame.padPx, одинаковым со всех четырёх сторон; текст-строки несут
 * те же xPx/widthPx, что и таб-системы (одна колонка у всех строк документа).
 * Горизонталь рамки привязана к полосе (левый край = leftOffsetPx − padPx),
 * не к полям документа; text-only тетрадь без полосы — рамки на оси набора.
 * Вертикаль — рамка ОБНИМАЕТ краевые элементы колонки снаружи: верх = верх
 * глифа цифры на верхней струне (rowFrame.digitGlyphHalfPx — цифры
 * центрированы на струне и выступают за её линию), низ = низ глифа нижней
 * цифры или стопка текстов колонок; у текст-строки — блок переноса. План
 * ДОРАЩИВАЕТ межстрочные зоны до 2·padPx + minGapPx (строки раздвигаются,
 * высота документа растёт — слоты строк двигаются, высоты строк не меняются):
 * паддинг рамки равен padPx со всех сторон, зазор между рамками соседних
 * строк — не меньше minGapPx (ревизии по скриншотам устройства: струна
 * торчала над рамкой — «полоса ± insetPx»; затем стыки 0px и цифры впритык
 * к пунктиру — границы по линиям струн).
 * Ревизия «рамка-якорь» (ТЗ этапа 7 §11.3): вертикаль рамки — и есть полоса
 * упаковки своей строки (ячейка партиции rowOffsetsPx, №28): верх ячейки =
 * верх рамки юнита (для таб-строки — первой системы), стык соседних ячеек
 * проходит по верхнему пунктиру следующей строки, зазор между рамками
 * (≥ minGapPx) и краевые хвосты лежат внутри ячеек — зона «СОЗДАТЬ» захвата
 * (Т2). «Палец на пунктире»: ни одна точка вертикали рамки не принадлежит
 * двум строкам — захват по видимой рамке всегда даёт именно эту строку.
 * Параметры штриха — theme.rowFrame, цвет штрихов — colors.muted (ревью Д1).
 * Зона захвата (ТЗ этапа 7 Т2, лонг-тап): прямоугольник рамки — ЕДИНИЦА
 * ДРАГА-ЗАХВАТА контейнера, зоны захвата = прямоугольники рамок (план несёт
 * их отдельной hit-таблицей rowFrameZones, №36). Рисуется ПОД контентом
 * своей строки: план кладёт рамку раньше примитивов системы/строки — порядок
 * списка примитивов и есть порядок отрисовки потребителя (№14). Только в
 * правке: план чтения (rowHandles: false, №40) рамок не несёт — гейт тот же,
 * что у зон захвата.
 * Вертикальные прямоугольники рамок вычислены ДО основного прохода
 * (rowFrameRects) — паддинг низа зависит от контента СЛЕДУЮЩЕЙ строки,
 * которого при эмиссии своей строки ещё нет (№14: детерминированная функция
 * тех же входов).
 */
export interface RowBandFramePrimitive {
  readonly kind: 'rowBandFrame';
  /** Строка ленты — владелец полосы; срез окна (applyDrawWindow, №28) фильтрует по нему. */
  readonly lineId: EntityId;
  /**
   * Левый край рамки: левый край центрального блока = leftOffsetPx − padPx
   * (text-only тетрадь — ось набора). Один у всех рамок документа данной
   * ширины и расклада.
   */
  readonly xPx: number;
  /**
   * Верх рамки: верх контента строки − padTop (min(padPx, доля зоны сверху)).
   * Совпадает с верхом ячейки этой строки в rowOffsetsPx (№28, ревизия
   * «рамка-якорь», ТЗ этапа 7 §11.3); исключение — первая строка ленты: та
   * начинается с documentTopPaddingPx (№7), зона над рамкой — «СОЗДАТЬ».
   */
  readonly yPx: number;
  /**
   * Ширина рамки: ширина таб-полосы + 2·padPx (правый край = полоса + padPx;
   * text-only — ширина оси набора). Одна у всех рамок документа.
   */
  readonly widthPx: number;
  /** Высота рамки: контент по вертикали + padTop + padBottom. */
  readonly heightPx: number;
}

/**
 * Цель выделения (№40, №35): локальный словарь rendering поверх domain-id
 * (№19) — ячейка (пересечение струны и колонки, №20) или колонка целиком.
 * Один словарь на вход и выход интерактивности: опция selection плана и
 * результат hit-теста (hit-test.ts) говорят на одном языке, application-типов
 * здесь нет (R3: инфраструктура не импортирует вверх).
 */
export interface CellTarget {
  readonly kind: 'cell';
  readonly lineId: EntityId;
  readonly columnId: EntityId;
  /** Индекс струны ячейки: 0 — верхняя (№2). */
  readonly stringIndex: number;
}

/** Цель выделения «колонка» (№35): строка ленты + колонка модели. */
export interface ColumnTarget {
  readonly kind: 'column';
  readonly lineId: EntityId;
  readonly columnId: EntityId;
}

/**
 * Цель выделения «диапазон колонок» (№36, путь 2): drag вдоль таб-строки
 * расширяет выделение «как в тексте». columnIds — колонки диапазона в
 * порядке модели; план подсвечивает полосой каждую из них в своей системе
 * (соседние полосы смыкаются — колонки мащивают полосу без зазоров).
 */
export interface ColumnRangeTarget {
  readonly kind: 'column-range';
  readonly lineId: EntityId;
  readonly columnIds: readonly EntityId[];
}

/**
 * Цель выделения «набор строк» (Т2а, этап 7, шаг S2): лонг-тапы по рамкам
 * контейнеров накапливают строки ленты — таб-строки и строки текст-полос.
 * lineIds — в порядке модели (по образцу column-range); подсветка — по
 * примитиву на каждую рамку строки (SelectionRowBandFramePrimitive).
 */
export interface LinesTarget {
  readonly kind: 'lines';
  readonly lineIds: readonly EntityId[];
}

/** Выделение — ячейка, колонка, диапазон колонок или набор строк (№5, №35, №36, Т2а). */
export type SelectionTarget = CellTarget | ColumnTarget | ColumnRangeTarget | LinesTarget;

/**
 * Рамка выделенной ячейки (№40): прямоугольник вокруг пересечения струны и
 * колонки — по границам колонки по x, от середины зазора до соседней струны
 * сверху до середины зазора снизу по y. Рисуется поверх контента (№40).
 */
export interface SelectionCellFramePrimitive {
  readonly kind: 'selectionCellFrame';
  readonly lineId: EntityId;
  readonly columnId: EntityId;
  readonly stringIndex: number;
  readonly systemIndex: number;
  /** Левый край ячейки (= левый край колонки, px). */
  readonly xPx: number;
  /** Верх рамки: y линии струны минус полувысота ячейки, px. */
  readonly yPx: number;
  /** Ширина ячейки = ширина колонки (px). */
  readonly widthPx: number;
  /** Высота рамки: удвоенная полувысота ячейки (px). */
  readonly heightPx: number;
}

/**
 * Полоса выделенной колонки (№40, №35): вертикальная полоса по границам
 * колонки от верха полосы системы (зона заголовка, №35) до её низа.
 */
export interface SelectionColumnBandPrimitive {
  readonly kind: 'selectionColumnBand';
  readonly lineId: EntityId;
  readonly columnId: EntityId;
  readonly systemIndex: number;
  /** Левый край полосы (= левый край колонки, px). */
  readonly xPx: number;
  /** Верх полосы: зона заголовка — полоса в один advance над первой струной (№35). */
  readonly yTopPx: number;
  /** Ширина полосы = ширина колонки (px). */
  readonly widthPx: number;
  /** Низ полосы: низ полосы системы (замыкание с зазором текстов, №32). */
  readonly yBottomPx: number;
}

/**
 * Подсветка выделенной строки ленты (Т2а, этап 7, шаг S2): accent-пунктир и
 * полупрозрачная заливка ПОВЕРХ пунктирной рамки полосы (rowBandFrame, ТЗ
 * этапа 7 Т1) и контента своей строки. Геометрия — прямоугольник рамки-
 * родителя из первого прохода: у таб-строки примитив на КАЖДУЮ систему, у
 * текст-строки — один. Чисто визуальный: на hit-геометрию не влияет
 * (лонг-тап по рамке захватывает контейнер — зоны rowFrameZones, Т2), на
 * модель не влияет (№14). Рисуется после контента своей строки — дисциплина примитивов
 * выделения (№40); окном (№28) режется по lineId, как рамка-родитель.
 */
export interface SelectionRowBandFramePrimitive {
  readonly kind: 'selectionRowBandFrame';
  /** Строка ленты — владелец выделенной рамки. */
  readonly lineId: EntityId;
  /** Левый край рамки (= рамка полосы строки, px). */
  readonly xPx: number;
  /** Верх рамки (= рамка полосы строки, px). */
  readonly yPx: number;
  /** Ширина рамки (px). */
  readonly widthPx: number;
  /** Высота рамки (px). */
  readonly heightPx: number;
}

/** Примитив плана — один из видов ниже; рендерер диспатчит по kind. */
export type DrawPrimitive =
  | StringLinePrimitive
  | TuningLabelPrimitive
  | FretDigitPrimitive
  | BarlinePrimitive
  | ColumnTextPrimitive
  | TextRowPrimitive
  | RowBandFramePrimitive
  | SelectionCellFramePrimitive
  | SelectionColumnBandPrimitive
  | SelectionRowBandFramePrimitive;

/** План отрисовки документа (№14, №23): примитивы в порядке построения ленты. */
export interface NotebookDrawPlan {
  /** Примитивы окна (или всего документа, если окно не задано), №28. */
  readonly primitives: readonly DrawPrimitive[];
  /**
   * Зоны тапа (№5, №35) — px-прямоугольники с готовыми координатами, тем же
   * детерминированным переводом символов движка в px (№14): cell — рамка
   * пересечения струна×колонка, columnHeader — полоса колонки высотой в один
   * advance над первой струной (зона заголовка, №35; см. эмиссию в
   * emitSystemPrimitives). Порядок: слева направо по системам и строкам
   * ленты; hit-test (hit-test.ts) — чистая функция над ними.
   */
  readonly hitZones: readonly HitZone[];
  /** Ширина документа в px — эхо опции: полоса, по которой резались текст-строки. */
  readonly widthPx: number;
  /**
   * Полная высота документа в px — верхний отступ документа (№7, №32:
   * theme.documentTopPaddingPx входит один раз) плюс сумма высот ВСЕХ строк
   * ленты, независимо от окна: окно режет примитивы, но не геометрию
   * документа (№28).
   */
  readonly heightPx: number;
  /**
   * Границы ячеек ленты в px документа (№28): ячейка i занимает
   * [rowOffsetsPx[i], rowOffsetsPx[i + 1]); длина — rowCount + 1, первый
   * элемент — верхний отступ документа (№7), последний равен heightPx.
   * Ревизия «рамка-якорь» (ТЗ этапа 7 §11.3): партиция остаётся непрерывной
   * (ячейки стыкуются без «дыр»), но семантика границ — рамочная: верх
   * ячейки i = верх рамки юнита i (для таб-строки — первой системы, см.
   * rowBandFrame), низ ячейки = верх рамки следующей строки. Зазор между
   * рамками соседних строк (≥ minGapPx) и краевые хвосты лежат ВНУТРИ
   * ячеек — зона «СОЗДАТЬ» захвата (Т2); над первой ячейкой — зона
   * «СОЗДАТЬ» верха документа [0..documentTopPaddingPx). Окно таблицу не
   * режет: перевод прокрутки в окно (computeDrawWindow) работает по полной
   * геометрии при любом срезе примитивов.
   */
  readonly rowOffsetsPx: readonly number[];
  /**
   * Строка ленты (lineId) по индексу строки (№28) — выровнено с началом
   * rowOffsetsPx: строке i отвечают [rowOffsetsPx[i], rowOffsetsPx[i + 1])
   * и rowLineIds[i]. У полосы текст-строк (Т2а) это id ПОЛОСЫ — одна ячейка
   * партиции на полосу; члены доступны по rowMemberIds[i] и рамкам.
   * Срез окна (applyDrawWindow) фильтрует примитивы и зоны по lineId —
   * ровно та семантика, что у среза строк в buildNotebookDrawPlan.
   */
  readonly rowLineIds: readonly EntityId[];
  /**
   * Члены полос по строкам (Т2а): выровнено с rowLineIds — id членов полосы
   * строки i, у таб-строки список пуст. Нужен срезу окна (примитивы членов
   * несут СВОИ id, строка ряда — id полосы: видимая строка = полоса + члены)
   * и экрану — разбор ряда на строки без обращения к модели.
   */
  readonly rowMemberIds: readonly (readonly EntityId[])[];
  /**
   * Число строк переноса по членам полос (правка «высота = сумма»,
   * 2026-12-06): lineId → ЭФФЕКТИВНАЯ высота строки в строках рамки
   * (max(перенос контента, minRows)). Потребитель — экран при объединении
   * (merge-text-lines.memberRows): UI передаёт домену измеренные высоты,
   * домен пишет сумму в minRows результата. У таб-строк записи нет.
   */
  readonly textRowCountByLine: Readonly<Record<EntityId, number>>;
  /**
   * Зоны захвата строки ленты (ТЗ этапа 7 Т2, №36): hit-геометрия лонг-тапа
   * контейнеров в px документа — по одной на КАЖДУЮ рамку rowBandFrame
   * (таб-строка — по зоне на систему с lineId строки-владельца: захват в
   * рамке любой системы — контейнер этой строки; полоса текст-строк — по
   * зоне на ЧЛЕНА, у каждого своя рамка-сегмент). Прямоугольник зоны =
   * прямоугольник рамки (tabFrameRects/textFrameRects первого прохода) —
   * новых измерений нет, геометрия документа не меняется (№14). Зона —
   * одновременно ЕДИНИЦА ДРАГА: rect определяет и содержимое превью
   * (отсечение делает оверлей канвы), и drag-state экрана (ревизия 2 —
   * перемещается контейнер, не полоса строки). Порядок списка — порядок
   * построения ленты (№14); «первая содержащая» в hit-тесте однозначна —
   * рамки не пересекаются (зазор ≥ minGapPx, §11.3). Потребители —
   * hitTestRowFrameZone (hit-test.ts) и пан-жест канвы (Т2). Срез окна
   * режет зоны по lineId вместе с примитивами: зона неотрисованной строки
   * захват не активирует. Только в правке (№40): план чтения
   * (DrawPlanOptions.rowHandles: false) несёт пустой список — без
   * захвата зонам нечего активировать.
   */
  readonly rowFrameZones: readonly RowFrameZone[];
  /**
   * Ручки вертикальных рёбер пунктирных рамок (Т2а, этап 7, S7): hit-зоны
   * драга размера текст-строк — по одной на ПРАВОЕ ребро сегмента каждой
   * строки (A4: тянется каждое ребро, кроме левого края строки у оси
   * набора; левый край члена пары — та же физическая кромка, что правое
   * ребро левого соседа, и обслуживается его ручкой — своей зоны не
   * получает). Сегмент строки — её доля ширины полосы (Т2а §2): зона несёт
   * геометрию сегмента (startPx, bandWidthPx) — вход резолвера
   * resolveTextLineResizeShare (домен), чтобы экран не собирал его сам
   * (R3). Порядок списка — порядок построения ленты; зоны не пересекаются
   * (кромки сегментов одной полосы разнесены, полосы стекаются вертикально).
   * Потребители — hitTestRowResizeEdge (hit-test.ts) и пан-жест канвы.
   * Срез окна режет зоны по lineId вместе с примитивами. Только в правке
   * (№40): гейт тот же, что у ручек строк — план чтения несёт пустой
   * список.
   */
  readonly resizeEdgeHandles: readonly RowResizeEdgeZone[];
}

/**
 * Зона тапа (№5, №35): px-прямоугольник плана с id сущностей модели —
 * «в этот прямоугольник тапнули → это сущность». Ячейка — пересечение
 * струна×колонка; зона заголовка колонки — полоса колонки высотой в один
 * advance над первой струной (заголовок, №35). Координаты — готовые px из
 * того же перевода, что и примитивы (№14).
 */
export interface HitZone {
  /** Прямоугольник зоны в px документа. */
  readonly rect: PxRect;
  /** Сущности модели, выбираемые тапом в зону. */
  readonly target: HitZoneTarget;
}

/**
 * Прямоугольник в px документа (инфраструктурный, №14): левый край и верх —
 * xPx/yPx, размеры — widthPx/heightPx.
 */
export interface PxRect {
  readonly xPx: number;
  readonly yPx: number;
  readonly widthPx: number;
  readonly heightPx: number;
}

/**
 * Зона захвата строки ленты (ТЗ этапа 7 Т2, №36): прямоугольник пунктирной
 * рамки-контейнера (rowBandFrame) — область лонг-тапа и единица драга.
 * lineId — строка ленты, владеющая контейнером: у таб-строки зона на КАЖДУЮ
 * систему несет один lineId строки (захват в рамке второй системы — та же
 * строка), у полосы текст-строк зона на КАЖДОГО ЧЛЕНА несет id самого члена
 * (каждая рамка-сегмент — отдельный контейнер). Прямоугольник — из того же
 * детерминированного перевода, что и примитивы (№14): карта рамок первого
 * прохода, новых измерений нет.
 */
export interface RowFrameZone {
  /** Строка ленты — владелец контейнера (таб-строка или член полосы). */
  readonly lineId: EntityId;
  /** Прямоугольник рамки в px документа (= RowBandFramePrimitive). */
  readonly rect: PxRect;
}

/**
 * Эффективная ширина касания вертикального ребра рамки (Т2а S7) в
 * логических px: полоса захвата ± половина вокруг пунктирной кромки. Отрисовку
 * зона не читает — рамка уже нарисована планом; шире становится только
 * hit-прямоугольник драга размера.
 */
export const RESIZE_EDGE_GRAB_WIDTH_PX = 24;

/**
 * Ручка вертикального ребра пунктирной рамки (Т2а, этап 7, S7): hit-зона
 * драга размера текст-строки — узкая вертикальная полоса вокруг пунктирной
 * кромки сегмента строки (RESIZE_EDGE_GRAB_WIDTH_PX), высотой в рамку
 * строки. lineId — строка, ЧЬЯ длина меняется этим ребром: у правого края
 * сегмента это сама строка; внутренняя граница пары — правое ребро ЛЕВОГО
 * соседа (A4: тяга границы растягивает/сжимает левую, правая скользит с
 * сохранением длины), поэтому левые кромки своих зон не имеют вовсе.
 * Геометрия сегмента (startPx — левый край сегмента, bandWidthPx — ширина
 * полной доли = 1) едет в зоне: вход чистого резолвера
 * resolveTextLineResizeShare собирается потребителем без собственной
 * арифметики (R3). xPx — сама кромка (пунктир), не центр полосы захвата.
 */
export interface RowResizeEdgeZone {
  /** Строка ленты, чья длина меняется драгом этого ребра. */
  readonly lineId: EntityId;
  /** Кромка ребра (пунктир рамки) в px документа — центр полосы захвата. */
  readonly xPx: number;
  /** Верх зоны: верх рамки строки. */
  readonly yPx: number;
  /** Высота зоны: высота рамки строки. */
  readonly heightPx: number;
  /** Левый край сегмента строки (ось + доли соседей слева), px. */
  readonly startPx: number;
  /** Ширина полной доли (доля = 1) — ширина полосы документа, px. */
  readonly bandWidthPx: number;
  /**
   * Ось набора полосы (левый край полной доли), px документа — вход
   * резолвера resolveTextLineResizeShare: кламп «край документа» (максимум
   * = 1 − офсет) считает офсет ОТ ОСИ, а не от левого края документа
   * (ревизия 2026-12-12 — регрессия зеркального драга без оси: кламп
   * завышал офсет на axisPx/bandWidthPx и запрещал рост строки вовсе).
   */
  readonly axisPx: number;
}

/**
 * Цель зоны тапа (№5, №35): ячейка (id строки, колонки, индекс струны) или
 * колонка (id строки, id колонки). Ровно один из двух — выбор между ячейкой
 * и колонкой делает hit-test по зоне, не потребитель (№5: тап всегда
 * разрешается ровно в одну цель).
 */
export type HitZoneTarget = CellTarget | ColumnTarget;

/**
 * Ёмкость полосы в символах движка (№20, №23; ревью ST-5, находка 17):
 * floor(ширина / advance), минимум 1 — единственное место перевода px
 * экрана в символы движка. Потребители — канва (layoutNotebook) и экран
 * (ёмкость новой таб-строки, №36): одна арифметика вместо двух копий.
 */
export function stripCapacityChars(widthPx: number, advancePx: number): number {
  return Math.max(1, Math.floor(widthPx / advancePx));
}

/**
 * Цель расклада в символах движка для ширины документа (ТЗ этапа 7 Т1,
 * ревизия по скриншоту пользователя): внутренняя ширина = widthPx минус
 * 2·(documentSidePaddingPx + rowFrame.padPx) — центральный блок (полоса
 * ± padPx рамки) гарантированно влезает внутрь полей документа; ёмкость
 * полосы считается от внутренней ширины, не от полной. ЕДИНАЯ точка перевода
 * px документа в символы цели: канва (buildFullDrawPlan) и экран (ёмкость
 * новой таб-строки, №36) берут цель отсюда — иначе новая строка получает
 * колонок «на полную ширину» и сразу переносится на вторую систему.
 */
export function layoutTargetWidthChars(widthPx: number, advancePx: number, theme: Theme): number {
  const contentInsetPx = theme.documentSidePaddingPx + theme.rowFrame.padPx;
  return stripCapacityChars(Math.max(0, widthPx - 2 * contentInsetPx), advancePx);
}

/** Опции построения плана: тема, единица перевода символов в px, measurer, окно. */
export interface DrawPlanOptions {
  /** Зашитая тема MVP (№32): отступы рамки, зазор меток строя, высота строк. */
  readonly theme: Theme;
  /** Advance моноширинного шрифта цифр лада в px — единица перевода (№32, ADR-0004). */
  readonly advancePx: number;
  /**
   * Ширина документа в px — первичная горизонтальная ось (ревизия Т1):
   * поля documentSidePaddingPx + rowFrame.padPx отсекают от неё ось набора
   * (contentInsetPx/innerWidthPx), по которой идёт ёмкость
   * (layoutTargetWidthChars). Центральный блок (ревизия Т1 №2): перенос и
   * центрирование текст-строк — по ширине таб-полосы (bandWidthPx), рамки
   * полос — полоса ± padPx (ТЗ этапа 7 Т1). Блок контента таб-систем (№23)
   * вкладывается в ось центрированием; полоса шире оси зажимается осью.
   */
  readonly widthPx: number;
  /** Измеритель пропорционального шрифта текст-строк (см. TextLineMeasurer). */
  readonly measurer: TextLineMeasurer;
  /**
   * Advance моно-шрифта меток строя в px (№2): резерв слева
   * (tuningLabelMarginPx) оборачивает буквы без лишнего воздуха. Не задан —
   * fallback на advancePx цифр: резерв чуть шире точного, метки чуть правее,
   * но внутри рамки (безопасное направление). Канва и экран меряют один
   * общий шрифт (getNotebookFonts) — планы совпадают by construction.
   */
  readonly tuningLabelAdvancePx?: number;
  /** Окно отрисовки (№28); не задано — план строится на всю ленту. */
  readonly window?: DrawWindow;
  /**
   * Выделение (№40): примитивы подсветки выбранной ячейки/колонки (№35),
   * диапазона колонок (№36) или набора строк (Т2а S2). Не задано — примитивов
   * выделения нет, план идентичен прежнему выводу (кроме новой, пустой, зоны
   * тапов hitZones — она не примитив).
   */
  readonly selection?: SelectionTarget;
  /**
   * Зоны захвата (ТЗ этапа 7 Т2) в плане: hit-геометрия лонг-тапа
   * контейнеров — только в правке (№40). Не задано или true — зоны
   * строятся (прямоугольники рамок rowBandFrame); false — план без зон
   * (чтение): захват лонг-тапом неактивен, hitTestRowFrameZone отвечает
   * null, worklet-скан канвы находит пустоту. Вместе с зонами гейтится и
   * сама пунктирная рамка полосы строки (rowBandFrame, ТЗ этапа 7 Т1) —
   * чтение не несёт ни зон, ни рамок. Само имя опции — историческое
   * (№36: прежние ручки drag'а удалены Т2), переименование не входило
   * в этап 7 (ревью А2).
   */
  readonly rowHandles?: boolean;
}

/** Вход шага «примитивы одной системы»: layout системы + словари модели строки. */
interface SystemPrimitivesInput {
  readonly out: DrawPrimitive[];
  /** Куда класть зоны тапов системы (№5, №35): ячейки и заголовки колонок. */
  readonly hitZones: HitZone[];
  readonly tabLayout: TabLineLayout;
  readonly system: LaidOutSystem;
  /** Колонки модели строки по id: план берёт из модели kind и ноты (№18, №19). */
  readonly columnsById: ReadonlyMap<EntityId, Column>;
  /** Тексты модели строки по id: план переносит текст без изменений (№24). */
  readonly textsById: ReadonlyMap<EntityId, string>;
  /** Строй строки (№2): MIDI-ноты струн — источник имён меток строя. */
  readonly tuning: readonly number[];
  /** Абсолютный верх системы в документе, px. */
  readonly topPx: number;
  /** Левый резерв полосы: зазор + самая широкая метка строя (tuningLabelMarginPx, №2). */
  readonly leftMarginPx: number;
  /**
   * Единый сдвиг центрирования всех таб-систем документа (№23, №7): блок
   * «резерв меток строя + полоса системы» центрируется в widthPx. Одинаков для
   * всех систем (полоса у систем одна — widthChars из MEASURE, №20).
   */
  readonly leftOffsetPx: number;
  readonly advancePx: number;
  /** y нижней струны системы от её верха, в символах (строк струн ≥ 1, №2). */
  readonly bottomStringYChars: number;
  /**
   * Выделение (№40), если оно относится к этой таб-строке: подсветка выбранной
   * ячейки/колонки рисуется в системе, где лежит целевая колонка (колонка
   * не рвётся между системами — перенос по тактам, №18). Набор строк (Т2а S2)
   * сюда не доходит — он подсвечивается рамками, а не по-системно: тип сужен
   * до системных целей.
   */
  readonly selection?: Exclude<SelectionTarget, LinesTarget>;
}

/**
 * Перенос текста текст-строки по ширине оси набора (№6, ADR-0004 п. 4):
 * текст сначала режется на абзацы по ЯВНЫМ переводам строки (правка
 * «\n — видимый перенос» 2026-12-06, ревизия ADR-0005 п. 5), затем каждый
 * абзац укладывается жадно — слово добавляется к строке, пока measurer
 * укладывает его в ось; не влезло — строка закрывается. Одиночное слово
 * шире оси уходит строкой целиком (перепуск допустим — по аналогии с тактом
 * шире полосы, ADR-0004 п. 3; резать слово план не имеет права — №24 о
 * запрете тихой обрезки). Пустой (или чисто-пробельный) абзац — одна видимая
 * пустая строка; текст без символов вовсе — одна пустая строка. Табуляции и
 * прочие пробельные символы ВНУТРИ абзаца остаются обычными пробелами;
 * перевод строки — разрыв, который модель хранит в объединённых строках
 * (Т2а S6: mergeTextLines склеивает через '\n') и рендер показывает глазами.
 * Детерминировано: никаких срезов по-другому.
 */
export function wrapTextLine(
  text: string,
  areaWidthPx: number,
  measurer: TextLineMeasurer,
): string[] {
  const rows: string[] = [];
  for (const paragraph of text.split('\n')) {
    const words = paragraph.split(/\s+/).filter((word) => word.length > 0);
    if (words.length === 0) {
      rows.push('');
      continue;
    }
    let current = '';
    for (const word of words) {
      const candidate = current.length === 0 ? word : `${current} ${word}`;
      if (measurer.measureTextWidthPx(candidate) <= areaWidthPx) {
        current = candidate;
        continue;
      }
      if (current.length > 0) {
        rows.push(current);
      }
      current = word;
    }
    if (current.length > 0) {
      rows.push(current);
    }
  }
  return rows.length === 0 ? [''] : rows;
}

/**
 * Имя ноты MIDI-числа без октавы (№2): E1→«E», A1→«A», D2→«D», G2→«G»;
 * полутона — с диезом («G#»). Отображение строя — забота рендера: модель
 * хранит MIDI-числа (№2), буквенные имена — формат отображения.
 */
const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'] as const;

export function midiToNoteName(midi: number): string {
  return NOTE_NAMES[((midi % 12) + 12) % 12];
}

/**
 * Левый резерв полосы таб-строки (№2, правка «равные паддинги» 2026-12-06):
 * зазор метки строя + ширина САМОЙ ШИРОКОЙ метки документа. Раньше резерв
 * был фиксированным отступом под ключ 𝄢 (4 символа); ключ удалён, резерв
 * заняли метки строя — и паддинг рамки слева (до букв) стал вдвое больше
 * паддинга справа (до конца струн). Теперь резерв точно оборачивает буквы:
 * левый край метки = левый край центрального блока (leftOffsetPx), и оба
 * паддинга рамки равны theme.rowFrame.padPx.
 *
 * Моно-шрифт меток (инвариант rendering-спеки): ширина имени = длина ×
 * advance, поэтому план обходится числом символов, а px даёт advance
 * шрифта меток (tuningLabelAdvancePx). Не задан — fallback на advance цифр:
 * метки (12px) уже цифр (16px), резерв выходит чуть шире точного — буквы
 * чуть правее идеала, но внутри рамки (безопасное направление).
 *
 * Максимум — по ВСЕМ таб-строкам документа: центральный блок один, метка
 * живёт в КАЖДОЙ системе (№2), и рамка любой строки не должна пересечь
 * буквы строки с более широким строем (напр. F#).
 */
export function tuningLabelMarginPx(
  notebook: Notebook,
  theme: Theme,
  advancePx: number,
  tuningLabelAdvancePx?: number,
): number {
  const labelAdvancePx = tuningLabelAdvancePx ?? advancePx;
  let widestChars = 0;
  for (const line of notebook.lines) {
    if (line.kind !== 'tab') {
      continue;
    }
    for (const midi of line.tuning) {
      widestChars = Math.max(widestChars, midiToNoteName(midi).length);
    }
  }
  return theme.tuningLabelGapPx + widestChars * labelAdvancePx;
}

/**
 * Низ полосы системы в символах (№24, №32): до самого низкого текста стопки,
 * а без текстов — до нижней струны; зазор строки текстов (TEXT_ROW_SPACING_CHARS)
 * замыкает полосу. Единственная точка формулы: и высота полосы в высоте строки
 * ленты (№28), и низ полосы выделенной колонки (№40, №35) замыкаются в одной
 * точке — полоса выделения не обрезает текстовую стопку своей системы.
 */
function systemStripBottomChars(system: LaidOutSystem, bottomStringYChars: number): number {
  return system.texts.reduce((max, text) => Math.max(max, text.yChars), bottomStringYChars);
}

/**
 * Примитивы одной системы (№20): линии струн по
 * y из layout (№2), цифры на пересечениях струна×колонка с центрированием,
 * черта — вертикаль через все струны (kind из модели по columnId, №18), тексты
 * колонок — стопкой под нижней струной, x = x колонки-владельца (№24).
 * Порядок примитивов детерминирован: струны, колонки слева направо,
 * тексты стопки по порядку layout (№14). (Басовый ключ 𝄢 удалён из отрисовки
 * правкой 2026-12-05; его отступ заняли метки строя — имя ноты каждой струны
 * слева от полосы, №2.)
 */
function emitSystemPrimitives(input: SystemPrimitivesInput): void {
  const {
    out,
    hitZones,
    tabLayout,
    system,
    columnsById,
    textsById,
    tuning,
    topPx,
    leftMarginPx,
    leftOffsetPx,
    advancePx,
    bottomStringYChars,
    selection,
  } = input;
  const lineId = tabLayout.lineId;
  // y нижней струны в px — единственный перевод символов в px на систему
  // (умножение на advance, №14/№32); делений в плане нет.
  const bottomStringYPx = bottomStringYChars * advancePx;

  // Линии струн (№2): y из layout — stringYChars выводится из tuning модели.
  // Классическая табулатура: низкая струна внизу — модельная струна s (0 —
  // нижняя, E1 в v1) рисуется на линии stringCount−1−s; переворот — забота
  // рендера, движок позиции струн не нумерует (№2, №14).
  const stringCount = tabLayout.stringYChars.length;
  tabLayout.stringYChars.forEach((yChars, visualIndex) => {
    out.push({
      kind: 'stringLine',
      lineId,
      systemIndex: system.index,
      stringIndex: stringCount - 1 - visualIndex,
      xPx: leftOffsetPx + leftMarginPx,
      yPx: topPx + yChars * advancePx,
      widthPx: system.widthChars * advancePx,
    });
  });

  // Метки строя (№2): имя ноты каждой струны — в резерве слева от полосы
  // (резерв точно оборачивает буквы — правка «равные паддинги»), правым краем к началу струн минус зазор темы;
  // y — линия своей струны (низкая внизу — см. линии струн выше). Метка в
  // КАЖДОЙ системе таб-строки — как ключ в нотной грамоте: начало каждой
  // строки полосы подписано строем, читается снизу вверх E-A-D-G (№2).
  tabLayout.stringYChars.forEach((yChars, visualIndex) => {
    const stringIndex = stringCount - 1 - visualIndex;
    const midi = tuning[stringIndex];
    if (midi === undefined) {
      throw new Error(
        `emitSystemPrimitives: у таб-строки ${lineId} tuning короче строк струн (${stringIndex})`,
      );
    }
    out.push({
      kind: 'tuningLabel',
      lineId,
      systemIndex: system.index,
      stringIndex,
      text: midiToNoteName(midi),
      xPx: leftOffsetPx + leftMarginPx - theme.tuningLabelGapPx,
      yPx: topPx + yChars * advancePx,
    });
  });

  // Колонки системы слева направо (№20): черта или цифры нот (№18, №3).
  for (const column of system.columns) {
    const modelColumn = columnsById.get(column.columnId);
    if (modelColumn === undefined) {
      throw new Error(`emitSystemPrimitives: в модели нет колонки ${column.columnId}`);
    }
    // Центр ячейки — точка пересечения струны и колонки (№20); черта ставится
    // по центру своей колонки (№18). x сдвинут центрированием блока (№23).
    const centerX =
      leftOffsetPx + leftMarginPx + (column.xChars + column.widthChars / 2) * advancePx;
    if (modelColumn.kind === 'barline') {
      out.push({
        kind: 'barline',
        lineId,
        columnId: column.columnId,
        systemIndex: system.index,
        xPx: centerX,
        yTopPx: topPx,
        yBottomPx: topPx + bottomStringYPx,
      });
      continue;
    }
    for (const note of modelColumn.notes) {
      const yChars = tabLayout.stringYChars[stringCount - 1 - note.stringIndex];
      if (yChars === undefined) {
        throw new Error(
          `emitSystemPrimitives: у таб-строки ${lineId} нет строки струн ${note.stringIndex}`,
        );
      }
      out.push({
        kind: 'fretDigit',
        lineId,
        columnId: column.columnId,
        noteId: note.id,
        systemIndex: system.index,
        stringIndex: note.stringIndex,
        fret: note.fret,
        xPx: centerX,
        yPx: topPx + yChars * advancePx,
      });
    }
  }

  // Тексты колонок (№24): x — x колонки-владельца из layout, y — строка стопки.
  for (const text of system.texts) {
    const value = textsById.get(text.textId);
    if (value === undefined) {
      throw new Error(`emitSystemPrimitives: в модели нет текста колонки ${text.textId}`);
    }
    out.push({
      kind: 'columnText',
      lineId,
      columnId: text.columnId,
      textId: text.textId,
      text: value,
      xPx: leftOffsetPx + leftMarginPx + text.xChars * advancePx,
      yPx: topPx + text.yChars * advancePx,
    });
  }

  // Зоны тапа (№5, №35): по зоне заголовка на каждую колонку — полоса в один
  // символ над верхней линией струн (заголовок, №35) — и по ячейке на каждое
  // пересечение струна×колонка. Координаты — тот же перевод символов движка
  // в px (№14): x колонок — из layout, y струн — из stringYChars. Зоны не
  // перекрываются и замащивают полосу системы колонки: заголовок [верх−advance,
  // первая струна], ячейки — от середины зазора до соседней струны (у верхней
  // струны рамка стянута к верху системы — выше неё зона заголовка, №35).
  // Порядок детерминирован: колонки слева направо, у колонки — заголовок,
  // затем ячейки по струнам сверху вниз.
  const stripLeftPx = leftOffsetPx + leftMarginPx;
  const firstStringYPx = topPx + (tabLayout.stringYChars[0] ?? 0) * advancePx;
  for (const column of system.columns) {
    const columnLeftPx = stripLeftPx + column.xChars * advancePx;
    const columnWidthPx = column.widthChars * advancePx;
    hitZones.push({
      rect: {
        xPx: columnLeftPx,
        yPx: firstStringYPx - advancePx,
        widthPx: columnWidthPx,
        heightPx: advancePx,
      },
      target: { kind: 'column', lineId, columnId: column.columnId },
    });
    tabLayout.stringYChars.forEach((yChars, visualIndex) => {
      const stringYPx = topPx + yChars * advancePx;
      const topYPx = Math.max(topPx, stringYPx - advancePx);
      const bottomYPx = stringYPx + advancePx;
      hitZones.push({
        rect: {
          xPx: columnLeftPx,
          yPx: topYPx,
          widthPx: columnWidthPx,
          heightPx: bottomYPx - topYPx,
        },
        target: {
          kind: 'cell',
          lineId,
          columnId: column.columnId,
          stringIndex: stringCount - 1 - visualIndex,
        },
      });
    });
  }

  // Подсветка выделения (№40): в системе, где лежит выделенная цель (колонка
  // не рвётся между системами — перенос по тактам, №18). Ячейка — рамка
  // пересечения струна×колонка (по y — границы зоны ячейки, №5); колонка —
  // полоса по границам колонки от зоны заголовка до низа полосы системы
  // (№35); диапазон (№36, путь 2) — полоса на КАЖДУЮ выделенную колонку
  // системы: колонки мащивают полосу без зазоров, соседние полосы смыкаются
  // в сплошную подсветку «как в тексте». Примитивы выделения идут ПОСЛЕ
  // контентных — рендерер рисует поверх (№40).
  if (selection !== undefined && selection.lineId === lineId) {
    // Множество выделенных колонок: диапазон — все его колонки, одиночная
    // цель — одна. Считается один раз на систему, порядок Set не влияет
    // на вывод — эмиссия идёт по system.columns слева направо (№14).
    const selectedColumns: ReadonlySet<EntityId> =
      selection.kind === 'column-range'
        ? new Set<EntityId>(selection.columnIds)
        : new Set<EntityId>([selection.columnId]);
    for (const column of system.columns) {
      if (!selectedColumns.has(column.columnId)) {
        continue;
      }
      const columnLeftPx = stripLeftPx + column.xChars * advancePx;
      const columnWidthPx = column.widthChars * advancePx;
      if (selection.kind !== 'cell') {
        out.push({
          kind: 'selectionColumnBand',
          lineId,
          columnId: column.columnId,
          systemIndex: system.index,
          xPx: columnLeftPx,
          yTopPx: firstStringYPx - advancePx,
          widthPx: columnWidthPx,
          // Низ полосы системы — с текстовой стопкой (см. systemStripBottomChars):
          // та же точка замыкания, что в высоте полосы (№24, №32).
          yBottomPx:
            topPx +
            (systemStripBottomChars(system, bottomStringYChars) + TEXT_ROW_SPACING_CHARS) *
              advancePx,
        });
        continue;
      }
      const yChars = tabLayout.stringYChars[stringCount - 1 - selection.stringIndex];
      if (yChars === undefined) {
        throw new Error(
          `emitSystemPrimitives: у таб-строки ${lineId} нет строки струн ${selection.stringIndex}`,
        );
      }
      const stringYPx = topPx + yChars * advancePx;
      const topYPx = Math.max(topPx, stringYPx - advancePx);
      const bottomYPx = stringYPx + advancePx;
      out.push({
        kind: 'selectionCellFrame',
        lineId,
        columnId: column.columnId,
        stringIndex: selection.stringIndex,
        systemIndex: system.index,
        xPx: columnLeftPx,
        yPx: topYPx,
        widthPx: columnWidthPx,
        heightPx: bottomYPx - topYPx,
      });
    }
  }
}

/** Доля считается «нулём» для левой кромки документа (шум float из JSON/долей). */
const FRAME_EDGE_EPS_SHARE = 1e-6;

/**
 * Подсветка строки из её рамки-родителя (Т2а S2): геометрия та же — рамка и
 * есть полоса строки (ТЗ этапа 7 §11.3), вид другой — accent-пунктир с
 * заливкой вместо серого штриха. Чистый перевод без своей арифметики (№14).
 */
function selectionRowBandFrameOf(frame: RowBandFramePrimitive): SelectionRowBandFramePrimitive {
  return {
    kind: 'selectionRowBandFrame',
    lineId: frame.lineId,
    xPx: frame.xPx,
    yPx: frame.yPx,
    widthPx: frame.widthPx,
    heightPx: frame.heightPx,
  };
}

/** Индекс строки ленты, обрезанный по границам ленты (окно №28 не выходит наружу). */
function clampRowIndex(value: number, rowCount: number): number {
  const upper = Math.max(rowCount - 1, 0);
  return Math.min(Math.max(value, 0), upper);
}

/**
 * План отрисовки тетради (№14, №23): лента строк топ-даун — строки ленты модели
 * в порядке следования (№6), системы таб-строки одна под другой (№18), текст-строки —
 * стопкой своих строк переноса. Каждая строка раскладывается независимо от остальных
 * (№28): офсеты строк — накопительная сумма высот. Детерминированная функция:
 * повторный вызов на тех же входах даёт идентичный план (№14).
 *
 * Высота строки ленты, в px:
 * - таб-строка — сумма высот полос своих систем; полоса системы — нижняя струна
 *   плюс стопка её текстов (№24) плюс один символ зазора (TEXT_ROW_SPACING_CHARS, №32);
 * - текст-строка — число строк переноса · theme.fonts.textLine.lineHeight
 *   плюс вертикальный отступ сверху и снизу (theme.textLinePaddingPx, №32).
 *
 * Поля страницы (№7): документ начинается с theme.documentTopPaddingPx
 * (входит в heightPx один раз), таб-системы едут единым блоком, центрированным
 * в widthPx (№23); тот же блок задаёт горизонталь остального контента —
 * перенос и центрирование строк переноса текст-строк идут по ширине блока
 * контента (band), а рамки полос (ТЗ этапа 7 Т1) стоят в полях документа
 * (одинаковые x и ширина у рамок таб-систем и текст-строк; зазор
 * «пунктир → полоса» = padPx (центральный блок, Т1 №2)), вертикаль —
 * обнимают контент строки снаружи (rowFrameRects ниже).
 *
 * @param notebook модель тетради — источник kind колонок, нот и текстов (№19, №23)
 * @param layout результат прохода движка по этой же модели (layoutNotebook, №14);
 *   расхождение множеств строк ленты — таб-строк и текст-строк — модели и layout
 *   в любую сторону — контракт-дефект: один throw до построения плана с
 *   перечнем расхождений
 * @param options тема, advancePx, ширина документа, measurer, окно (№28)
 *   и зоны захвата (Т2; №40 — в чтении rowHandles: false, имя опции
 *   историческое — №36)
 * @returns план с px-примитивами и полной высотой документа
 */
/**
 * Единица вертикали рамок (ревизия Т1 по скриншоту устройства): система
 * таб-строки или текст-строка целиком — то, что обнимает одна пунктирная
 * рамка. Границы контента — в px БАЗОВОЙ геометрии (до доращивания зон);
 * сдвиг единиц вниз — unitShiftsPx, применяется и к рамкам, и к контенту.
 */
interface RowUnitBounds {
  /** Строка ленты — владелец: таб-строка или полоса (Т2а). */
  readonly lineId: EntityId;
  /** Порядковый номер системы внутри строки; у полосы текст-строк — null. */
  readonly systemOrdinal: number | null;
  /**
   * Члены полосы (Т2а) — рамки строятся ПО ЧЛЕНАМ на общей вертикали юнита;
   * у таб-строки поле отсутствует. Порядок = порядок полосы.
   */
  readonly memberIds?: readonly EntityId[];
  /** Верх контента: верх глифа цифры верхней струны / верх блока переноса. */
  readonly contentTopPx: number;
  /** Низ контента: низ глифа нижней цифры, стопка текстов или блок переноса. */
  readonly contentBottomPx: number;
}
export function buildNotebookDrawPlan(
  notebook: Notebook,
  layout: NotebookLayout,
  options: DrawPlanOptions,
): NotebookDrawPlan {
  const { theme, advancePx, widthPx, measurer } = options;
  // Зоны захвата (ТЗ этапа 7 Т2) — hit-геометрия лонг-тапа контейнеров,
  // правочный аффорданс (№40): чтение строит план без зон и рамок
  // (rowHandles: false; имя опции историческое — №36).
  const includeRowHandles = options.rowHandles !== false;
  // Левый резерв полосы (№2, правка «равные паддинги» 2026-12-06): зазор
  // метки строя + ширина самой широкой метки документа. Бывший отступ под
  // ключ (clefMarginChars · advance, 4 символа) держал мёртвый воздух: ключ
  // удалён, и паддинг рамки слева (до букв строя) был ~втрое больше паддинга
  // справа (до конца струн) — скриншот пользователя. Теперь буквы прижаты к
  // левому краю блока на тот же padPx, что струны к правому.
  const leftMarginPx = tuningLabelMarginPx(
    notebook,
    theme,
    advancePx,
    options.tuningLabelAdvancePx,
  );
  const textRowHeightPx = theme.fonts.textLine.lineHeight;
  const textLinePaddingPx = theme.textLinePaddingPx;
  const documentTopPaddingPx = theme.documentTopPaddingPx;
  // Отступы пунктирной рамки (ТЗ этапа 7, Т1; ревизия «центральный блок»):
  // padPx — единый паддинг «пунктир → контент» СО ВСЕХ СТОРОН; minGapPx —
  // минимальный зазор между рамками соседних строк (план доращивает
  // межстрочные зоны до 2·padPx + minGapPx); digitGlyphHalfPx — полвысоты
  // глифа цифры лада (краевой элемент колонки). Та же группа темы, что у
  // всего пунктира рамки (№32) — план число не дублирует.
  const rowFramePadPx = theme.rowFrame.padPx;
  const rowFrameMinGapPx = theme.rowFrame.minGapPx;
  const rowFrameDigitHalfPx = theme.rowFrame.digitGlyphHalfPx;
  // ОСЬ НАБОРА — первичная горизонталь документа (ревизия Т1): контент живёт
  // за полями documentSidePaddingPx и padPx рамки. Суммарный отступ края
  // документа до оси; ёмкость (layoutTargetWidthChars) считает цель расклада
  // от внутренней ширины, поэтому на производственной ёмкости блок контента
  // влезает в ось целиком.
  const contentInsetPx = theme.documentSidePaddingPx + rowFramePadPx;
  const innerWidthPx = Math.max(0, widthPx - 2 * contentInsetPx);

  // ЦЕНТРАЛЬНЫЙ БЛОК (термин продукта, ревизия Т1 №2): рамки всех строк —
  // ширина таб-полосы ± padPx со всех сторон. Блок «резерв меток строя + полоса
  // системы» берётся из ПЕРВОЙ таб-системы layout (полоса у всех систем одна —
  // widthChars фиксируется в MEASURE, №20; системы одной строки делят её).
  // Текст-строки блока не образуют, но живут ВНУТРИ блока: перенос и
  // центрирование — по ширине полосы (bandWidthPx), их рамки — те же
  // bandLeftPx/bandWidthPx. text-only тетрадь: полосы нет — рамки на оси
  // набора. leftOffsetPx (центрирование блока, №23) нужен и эмиссии систем —
  // объявлен здесь, до первого прохода. max(0, …) — страховка вырожденной
  // цели (ручной layout шире оси): блок прижат к левому краю оси.
  let tabStripChars: number | undefined;
  for (const entry of layout.ribbon) {
    if (entry.kind === 'tab') {
      const first = entry.systems[0];
      if (first !== undefined) {
        tabStripChars = first.widthChars;
        break;
      }
    }
  }
  const bandWidthPx =
    tabStripChars === undefined
      ? innerWidthPx
      : // Полоса шире оси (вырожденный ручной расклад) зажимается осью:
        // перенос и рамки не вылезают за документ.
        Math.min(leftMarginPx + tabStripChars * advancePx, innerWidthPx);
  const leftOffsetPx =
    tabStripChars === undefined
      ? contentInsetPx
      : contentInsetPx +
        Math.max(0, (innerWidthPx - (leftMarginPx + tabStripChars * advancePx)) / 2);
  // Горизонталь рамок = ЦЕНТРАЛЬНЫЙ БЛОК: полоса ± padPx (text-only тетрадь —
  // ось набора: блока нет, рамки стоят на его границах).
  const frameXPx = tabStripChars === undefined ? contentInsetPx : leftOffsetPx - rowFramePadPx;
  const frameWidthPx = tabStripChars === undefined ? innerWidthPx : bandWidthPx + 2 * rowFramePadPx;
  // Ось набора и боковой паддинг рамки (Т2а §2, S7): сегменты строк полос
  // откладываются от оси; у text-only тетради рамки стоят НА оси (блока нет,
  // бокового паддинга нет) — рёбра совпадают с кромками сегментов. Обе
  // величины выводятся из готовых frameXPx/frameWidthPx — собственной
  // арифметики расклада здесь нет (№14).
  const framePadXPx = tabStripChars === undefined ? 0 : rowFramePadPx;
  const axisXPx = frameXPx + framePadXPx;
  // Доли длины строк полос (Т2а §2, A2): lineId → сегмент { смещение =
  // доли соседей слева, длина }. Источник — модель (инфраструктура читает
  // домен легально, R3): layout несёт доли членов pass-through без
  // горизонтальных координат (№23), а расклад бок-о-бок в одной ячейке
  // ряда строится здесь. Суммы долей, выходящие за 1 (чужой JSON),
  // клампятся defensively: сегменты не уводят кромки за край документа,
  // длины не отрицательны. Соглашение «нет поля = вся ширина» (§2).
  // Модельные члены полос по id (правка «высота = сумма», 2026-12-06):
  // layout несёт членов pass-through без minRows (ревизия №23) — минимум
  // высоты берётся из МОДЕЛИ, единственного источника семантики (№19).
  const textLineById = new Map<EntityId, TextLine>();
  for (const line of notebook.lines) {
    if (line.kind === 'text-band') {
      for (const member of line.lines) {
        textLineById.set(member.id, member);
      }
    }
  }
  const textRowCountByLine: Record<EntityId, number> = {};
  const textSegments = new Map<EntityId, { offsetShare: number; lengthShare: number }>();
  for (const line of notebook.lines) {
    if (line.kind !== 'text-band') {
      continue;
    }
    // Явный офсет члена (правка «удаление без сдвига», 2026-12-06):
    // offsetShare = offset ?? накопление долей слева. Клампы defensive
    // (чужой JSON): кромки не уводятся за край документа, длины ≥ 0.
    // accShare — «конец предыдущего члена»: члены без поля пакуются
    // вплотную за предыдущий (прежде поведение для всех).
    let accShare = 0;
    for (const member of line.lines) {
      const offsetShare = Math.max(0, Math.min(member.offset ?? accShare, 1));
      const lengthShare = Math.max(0, Math.min(member.length ?? 1, Math.max(0, 1 - offsetShare)));
      textSegments.set(member.id, { offsetShare, lengthShare });
      accShare = Math.max(accShare, offsetShare + lengthShare);
    }
  }

  // ─── Первый проход: границы контента строк и вертикали рамок ───────────
  // (ТЗ этапа 7 Т1, ревизии по скриншотам устройства: струна и ключ торчали
  // НАД рамкой — «слот ± insetPx» сжимал полосу внутрь при струне на верхе
  // слота (stringYChars[0] = 0, №2); затем стыки 0px и цифры впритык к
  // пунктиру — границы считались по линиям струн.) Рамка ОБНИМАЕТ краевые
  // элементы колонки снаружи: верх/низ рамки = краевой элемент ± паддинг;
  // межстрочные зоны доращиваются до 2·padPx + minGapPx (см. unitShiftsPx
  // ниже). Паддинг низа зависит от контента СЛЕДУЮЩЕЙ строки, которого при
  // эмиссии своей строки ещё нет, — поэтому вертикали рамок И сдвиги строк
  // считаются здесь, ДО основного прохода, по тем же формулам слотов, что и
  // основной цикл (№14: детерминированная функция тех же входов; высоты
  // строк не меняются — растёт зона МЕЖДУ строками, весь контент и рамки
  // едут вниз согласованно).
  //
  // Границы контента (ревизия Т1 №2 — КРАЕВЫЕ ЭЛЕМЕНТЫ КОЛОНКИ):
  //   таб-система  — верх: верх глифа цифры на верхней струне (цифра
  //                  центрирована на струне, глиф выступает за её линию —
  //                  digitGlyphHalfPx); низ: max(низ глифа цифры на нижней
  //                  струне, последняя строка стопки текстов + кегль текстов
  //                  колонок — хвост глифа оценён кеглем
  //                  theme.fonts.columnText.fontSize). Цена оценки погашена
  //                  ростом зон: отклонение меняет видимый воздух, не
  //                  пересечения.
  //   текст-строка — блок переноса: [rowTop + textLinePaddingPx,
  //                  rowTop + textLinePaddingPx + строки·lineHeight] — тот
  //                  же бюджет, что у высоты строки (№28, №32).
  // Заодно перенос текст-строк считается ОДИН раз (по ширине таб-полосы —
  // центральный блок): основной цикл берёт готовые строки переноса из
  // textRowsByLine (№14 — та же функция wrap).
  const textRowsByLine = new Map<EntityId, readonly string[]>();
  const units: RowUnitBounds[] = [];
  let frameCursorPx = documentTopPaddingPx;
  for (const entry of layout.ribbon) {
    if (entry.kind === 'tab') {
      const bottomStringYChars = entry.stringYChars[entry.stringYChars.length - 1];
      let heightPxAcc = 0;
      entry.systems.forEach((system, systemOrdinal) => {
        const systemTopPx = frameCursorPx + heightPxAcc;
        const stringsBottomPx = systemTopPx + bottomStringYChars * advancePx;
        const textStackBottomPx = system.texts.reduce(
          (max, text) =>
            Math.max(max, systemTopPx + text.yChars * advancePx + theme.fonts.columnText.fontSize),
          0,
        );
        units.push({
          lineId: entry.lineId,
          systemOrdinal,
          contentTopPx: systemTopPx - rowFrameDigitHalfPx,
          contentBottomPx: Math.max(stringsBottomPx + rowFrameDigitHalfPx, textStackBottomPx),
        });
        // Высота полосы — та же формула, что у основного цикла ниже: низ
        // полосы (тексты или нижняя струна) + зазор строки текстов (№24, №32).
        heightPxAcc +=
          (systemStripBottomChars(system, bottomStringYChars) + TEXT_ROW_SPACING_CHARS) * advancePx;
      });
      frameCursorPx += heightPxAcc;
    } else {
      // Полоса (Т2а): ОДНА единица рамок на полосу — члены едут бок-о-бок
      // в общей вертикали, курсор двигается один раз (одна ячейка партиции
      // №28 на полосу). Перенос каждого члена — по ширине ЕГО сегмента
      // (доля длины × ширина полосы; нет поля — вся ширина, прежнее
      // поведение). Сегменты — из модели (см. textSegments выше). Высота
      // ячейки — по самому высокому члену (число строк его переноса);
      // низкие члены центрируются вертикально своей рамкой, текст — сверху
      // (та же формула y, что у строки на всю ширину, №14).
      const memberIds = entry.members.map((member) => member.lineId);
      let bandMaxRows = 0;
      for (const member of entry.members) {
        const segment = textSegments.get(member.lineId) ?? { offsetShare: 0, lengthShare: 1 };
        const rows = wrapTextLine(member.text, segment.lengthShare * bandWidthPx, measurer);
        textRowsByLine.set(member.lineId, rows);
        // Минимум строк члена (правка «высота = сумма», 2026-12-06, ревизия
        // №23): рамка полосы считается по max(перенос контента, minRows) —
        // вертикальное объединение резервирует сумму высот членов, и
        // последующие правки текста рамку не сжимают. minRows — из модели
        // (textLineById: layout pass-through минимум не несёт).
        const memberRowsCount = Math.max(
          rows.length,
          textLineById.get(member.lineId)?.minRows ?? 0,
        );
        textRowCountByLine[member.lineId] = memberRowsCount;
        if (memberRowsCount > bandMaxRows) {
          bandMaxRows = memberRowsCount;
        }
      }
      const contentTopPx = frameCursorPx + textLinePaddingPx;
      units.push({
        lineId: entry.bandId,
        systemOrdinal: null,
        memberIds,
        contentTopPx,
        contentBottomPx: contentTopPx + bandMaxRows * textRowHeightPx,
      });
      frameCursorPx += bandMaxRows * textRowHeightPx + 2 * textLinePaddingPx;
    }
  }
  // Низ документа (база): конец последнего слота (та же сумма, №28); рамка
  // последней строки может дотянуться в свободную зону под контентом.
  const baseDocumentHeightPx = frameCursorPx;

  // ── Рост межстрочных зон (ревизия Т1 №2, «центральный блок») ────────────
  // Чтобы паддинг padPx держался СО ВСЕХ СТОРОН при зазоре minGapPx между
  // рамками соседних строк, зона между контентами соседних единиц должна
  // быть ≥ 2·padPx + minGapPx; нижняя краевая зона документа — ≥ 2·padPx
  // (краевая зона = паддинг рамки + хвост «СОЗДАТЬ» ≥ minGapPx — тот же
  // бюджет, что у межстрочных зон, З1/Т4; верхнее поле documentTopPaddingPx
  // уже даёт полный паддинг первой строке). Дефицит зон компенсируется
  // сдвигом строк ВНИЗ: строки раздвигаются, высота документа растёт,
  // высоты строк и их внутренняя арифметика не меняются. Сдвиг — часть
  // детерминированного перевода (№14): вычислен здесь, до основного
  // прохода, из тех же входов; основной проход применяет его к rowOffsetsPx
  // и всем y-координатам.
  const targetZonePx = 2 * rowFramePadPx + rowFrameMinGapPx;
  const unitShiftsPx: number[] = [];
  let shiftAccumPx = 0;
  units.forEach((unit, index) => {
    if (index > 0) {
      const zonePx = unit.contentTopPx - units[index - 1].contentBottomPx;
      shiftAccumPx += Math.max(0, targetZonePx - zonePx);
    }
    unitShiftsPx.push(shiftAccumPx);
  });
  const lastUnit = units[units.length - 1];
  const baseBottomZonePx =
    lastUnit === undefined ? 0 : baseDocumentHeightPx - lastUnit.contentBottomPx;
  const bottomGrowthPx =
    lastUnit === undefined
      ? 0
      : Math.max(0, 2 * rowFramePadPx + rowFrameMinGapPx - baseBottomZonePx);
  const documentHeightPx = baseDocumentHeightPx + shiftAccumPx + bottomGrowthPx;

  // Вертикали рамок (на сдвинутой геометрии): интерьерная сторона забирает
  // min(padPx, (зона − minGapPx)/2) — при доращенных зонах (≥ 2·padPx +
  // minGapPx) паддинг равен padPx ровно, зазор между рамками соседних строк
  // ≥ minGapPx, рамки не пересекаются и не касаются контента соседей;
  // краевые стороны (верх первой / низ последней единицы) — min(padPx,
  // зона/2). Семантика едина для таб- и текст-строк. Верх рамки — ЯКОРЬ
  // ячейки партиции: основной цикл ниже кладёт rowOffsetsPx строки = yPx
  // рамки её первого юнита (ревизия «рамка-якорь», ТЗ этапа 7 §11.3).
  const tabFrameRects = new Map<string, RowBandFramePrimitive>();
  const textFrameRects = new Map<EntityId, RowBandFramePrimitive>();
  units.forEach((unit, index) => {
    const topPx = unit.contentTopPx + unitShiftsPx[index];
    const bottomPx = unit.contentBottomPx + unitShiftsPx[index];
    const zoneAbovePx =
      index === 0 ? topPx : topPx - (units[index - 1].contentBottomPx + unitShiftsPx[index - 1]);
    const zoneBelowPx =
      index === units.length - 1
        ? documentHeightPx - bottomPx
        : units[index + 1].contentTopPx + unitShiftsPx[index + 1] - bottomPx;
    const padTopPx =
      index === 0
        ? Math.min(rowFramePadPx, zoneAbovePx / 2)
        : Math.min(rowFramePadPx, Math.max((zoneAbovePx - rowFrameMinGapPx) / 2, 0));
    const padBottomPx =
      index === units.length - 1
        ? Math.min(rowFramePadPx, zoneBelowPx / 2)
        : Math.min(rowFramePadPx, Math.max((zoneBelowPx - rowFrameMinGapPx) / 2, 0));
    // Горизонталь рамки — по СЕГМЕНТУ своей строки (Т2а §2, S7): x = ось +
    // смещение долей − боковой паддинг, ширина = длина × ширина полосы +
    // 2·паддинг. Таб-системы и строки без доли (сегмент = вся полоса)
    // дают ровно прежние frameXPx/frameWidthPx — расхождений со старой
    // геометрией нет (№14: детерминированная функция тех же входов).
    // Полоса (Т2а): рамка на КАЖДОГО члена — свои сегментные x/width,
    // общая вертикаль юнита (верх/низ и краевые паддинги одни на всех):
    // половины бок-о-бок в одной ячейке ряда. Рёбра (A4, правка автора
    // 2026-12-05 «рамки накладываются»; ревизия 2026-12-12 «граница на
    // столбце»): ЛЕВЫЙ паддинг — только у члена, стоящего вплотную к левой
    // кромке документа (доля 0), ПРАВЫЙ — у последнего члена полосы (наружное
    // правое ребро несёт паддинг всегда — ширина рамки правого члена не
    // прыгает при скольжении кромки S7). Раньше левый паддинг держал
    // «первый член полосы» — и рамка одиночки-пережильца (удалили левого
    // соседа, offset ½) уезжала на padPx левее своего столбца, не совпадая
    // с внутренними границами целых пар соседних полос. Внутренние границы
    // членов и плавающие левые края — БЕЗ паддинга: соседние рамки сходятся
    // к одной физической кромке (один пунктир на стыке), и пунктир рамки
    // совпадает с границей доли модели (длина — по пунктирной границе).
    // Полосы, упакованные от левого края, дают ровно прежнюю геометрию (№14).
    if (unit.systemOrdinal === null) {
      const memberIds = unit.memberIds ?? [];
      memberIds.forEach((memberId, memberIndex) => {
        const textSegment = textSegments.get(memberId) ?? { offsetShare: 0, lengthShare: 1 };
        const touchesLeftEdge = textSegment.offsetShare <= FRAME_EDGE_EPS_SHARE;
        const isLastMember = memberIndex === memberIds.length - 1;
        const frame: RowBandFramePrimitive = {
          kind: 'rowBandFrame',
          lineId: memberId,
          xPx:
            axisXPx + textSegment.offsetShare * bandWidthPx - (touchesLeftEdge ? framePadXPx : 0),
          yPx: topPx - padTopPx,
          widthPx:
            textSegment.lengthShare * bandWidthPx +
            (touchesLeftEdge ? framePadXPx : 0) +
            (isLastMember ? framePadXPx : 0),
          heightPx: bottomPx - topPx + padTopPx + padBottomPx,
        };
        textFrameRects.set(memberId, frame);
      });
    } else {
      const frame: RowBandFramePrimitive = {
        kind: 'rowBandFrame',
        lineId: unit.lineId,
        xPx: frameXPx,
        yPx: topPx - padTopPx,
        widthPx: frameWidthPx,
        heightPx: bottomPx - topPx + padTopPx + padBottomPx,
      };
      tabFrameRects.set(`${unit.lineId}#${unit.systemOrdinal}`, frame);
    }
  });

  // Центрирование блока контента (leftOffsetPx, №23) вычислено ВЫШЕ, до
  // первого прохода: горизонталь рамок (центральный блок) и перенос
  // текст-строк зависят от него.

  // Модель — источник истины о kind колонок, нотах и текстах (№19, №23):
  // layout-словарь координат их не дублирует.
  const tabLineById = new Map<EntityId, TabLine>();
  for (const line of notebook.lines) {
    if (line.kind === 'tab') {
      tabLineById.set(line.id, line);
    }
  }

  // Контракт «layout построен по этой модели» (№19, №23) сверяется в ОБЕ
  // стороны до цикла — по ВСЕМ id: строкам ленты (таб и полосы) и членам
  // полос (Т2а: запись layout несёт bandId и членов pass-through). Без
  // сверки поведение асимметрично: строка layout без модели — таб-строка
  // падает throw'ом в цикле, а член полосы молча отрисовался бы устаревшим;
  // строка модели без layout молча выпадает из плана (цикл идёт по
  // layout.ribbon) — тихая порча вывода. Одно invariant-сообщение называет
  // обе стороны расхождения; сверка дешёвая — два прохода по множествам id,
  // без роста сложности цикла.
  const modelLineIds = new Set<EntityId>();
  for (const line of notebook.lines) {
    modelLineIds.add(line.id);
    if (line.kind === 'text-band') {
      for (const member of line.lines) {
        modelLineIds.add(member.id);
      }
    }
  }
  const layoutLineIds = new Set<EntityId>();
  for (const entry of layout.ribbon) {
    if (entry.kind === 'tab') {
      layoutLineIds.add(entry.lineId);
    } else {
      layoutLineIds.add(entry.bandId);
      for (const member of entry.members) {
        layoutLineIds.add(member.lineId);
      }
    }
  }
  const modelOnlyIds: EntityId[] = [];
  const layoutOnlyIds: EntityId[] = [];
  for (const id of modelLineIds) {
    if (!layoutLineIds.has(id)) {
      modelOnlyIds.push(id);
    }
  }
  for (const id of layoutLineIds) {
    if (!modelLineIds.has(id)) {
      layoutOnlyIds.push(id);
    }
  }
  if (modelOnlyIds.length > 0 || layoutOnlyIds.length > 0) {
    throw new Error(
      `buildNotebookDrawPlan: layout не соответствует модели — ` +
        `в модели нет в layout: [${modelOnlyIds.join(', ')}]; ` +
        `в layout нет в модели: [${layoutOnlyIds.join(', ')}]`,
    );
  }

  const rowPrimitives: DrawPrimitive[][] = [];
  const rowHitZones: HitZone[][] = [];
  // Зоны захвата строки (ТЗ этапа 7 Т2): по одной на КАЖДУЮ рамку —
  // на систему таб-строки и на члена полосы текст-строк; выровнено с
  // rowOffsetsPx — см. RowFrameZone. Собирается по ВСЕЙ ленте: окно режет
  // срезом ниже. Только в правке (№40): includeRowHandles === false —
  // список пуст.
  const rowFrameZonesByRow: RowFrameZone[][] = [];
  // Ручки рёбер рамок (Т2а S7): по одной на текст-строку — правое ребро
  // её сегмента; собирается по ВСЕЙ ленте, окно режет срезом ниже. Только
  // в правке (№40): includeRowHandles === false — список пуст.
  const resizeEdgeZonesByRow: RowResizeEdgeZone[][] = [];
  // Таблица границ строк (№28, ревизия «рамка-якорь», ТЗ этапа 7 §11.3):
  // rowOffsets[i] — верх ЯЧЕЙКИ строки i (верх рамки юнита), последний
  // элемент — низ последней ячейки (= высота документа). Собирается всегда
  // по ВСЕЙ ленте: окно ниже режет примитивы, таблицу — никогда.
  const rowOffsetsPx: number[] = [];
  const rowLineIds: EntityId[] = [];
  // Члены полос по строкам (Т2а) — синхронно с rowLineIds; у таб-строк пусто.
  const rowMemberIds: EntityId[][] = [];
  // Поля «тетради» (№7): лента начинается с верхнего отступа документа (№32,
  // theme.documentTopPaddingPx) — зазор между статус-баром/краем и первой строкой.
  let yCursorPx = documentTopPaddingPx;
  // Индекс единицы рамок (RowUnitBounds), синхронный с этим проходом: сдвиги
  // межстрочных зон (unitShiftsPx, первый проход) применяются к y-координатам
  // контента; верх ячейки в rowOffsetsPx берётся готовым из рамки-якоря —
  // сдвиг уже учтён в её вертикали (та же арифметика, что при расчёте рамок,
  // №14).
  let unitIndex = 0;

  // Выделенный набор строк (Т2а S2): множество для проверки принадлежности,
  // одно на план; порядок Set не влияет на вывод — эмиссия идёт по ленте (№14).
  const selectedLineIds =
    options.selection !== undefined && options.selection.kind === 'lines'
      ? new Set<EntityId>(options.selection.lineIds)
      : null;

  for (const entry of layout.ribbon) {
    const rowTopPx = yCursorPx + (unitShiftsPx[unitIndex] ?? 0);
    // Верх ЯЧЕЙКИ партиции (№28) — верх РАМКИ юнита (для таб-строки — первой
    // системы), а не верх слота/контента (ревизия «рамка-якорь», ТЗ этапа 7
    // §11.3): стык соседних ячеек проходит по верхнему пунктиру следующей
    // строки, зазор между рамками (≥ minGapPx) и краевые хвосты остаются
    // внутри ячеек — зона «СОЗДАТЬ» будущего захвата (Т2). Рамки не двигаются
    // — двигается граница; арифметика слотов (yCursor/unitShifts) и высота
    // документа не тронуты (№14). У первой строки ячейка начинается с
    // верхнего отступа документа (№28) — зона над первой рамкой тоже
    // «СОЗДАТЬ» (верха документа).
    const anchorFrame =
      entry.kind === 'tab'
        ? tabFrameRects.get(`${entry.lineId}#0`)
        : textFrameRects.get(entry.members[0].lineId);
    if (anchorFrame === undefined) {
      throw new Error(
        `buildNotebookDrawPlan: не рассчитана рамка-якорь строки ${
          entry.kind === 'tab' ? entry.lineId : entry.bandId
        }`,
      );
    }
    rowOffsetsPx.push(rowOffsetsPx.length === 0 ? documentTopPaddingPx : anchorFrame.yPx);
    rowLineIds.push(entry.kind === 'tab' ? entry.lineId : entry.bandId);
    rowMemberIds.push(entry.kind === 'tab' ? [] : entry.members.map((member) => member.lineId));
    const prims: DrawPrimitive[] = [];
    const zones: HitZone[] = [];
    let heightPx: number;

    if (entry.kind === 'tab') {
      const modelLine = tabLineById.get(entry.lineId);
      if (modelLine === undefined) {
        throw new Error(`buildNotebookDrawPlan: в модели нет таб-строки ${entry.lineId}`);
      }
      const columnsById = new Map<EntityId, Column>(
        modelLine.columns.map((column) => [column.id, column]),
      );
      const textsById = new Map<EntityId, string>(
        modelLine.texts.map((text) => [text.id, text.text]),
      );
      const stringYChars = entry.stringYChars;
      const lastStringIndex = stringYChars.length - 1;
      if (lastStringIndex < 0) {
        throw new Error(`buildNotebookDrawPlan: таб-строка ${entry.lineId} без строк струн`);
      }
      const bottomStringYChars = stringYChars[lastStringIndex];

      // Системы одна под другой (№18): офсеты систем — накопительная сумма высот.
      // Порядковый номер системы нужен рамке (ключ первого прохода, см. выше).
      heightPx = 0;
      const rowSelection =
        options.selection !== undefined &&
        options.selection.kind !== 'lines' &&
        options.selection.lineId === entry.lineId
          ? options.selection
          : undefined;
      const rowShiftPx = unitShiftsPx[unitIndex] ?? 0;
      for (const [systemOrdinal, system] of entry.systems.entries()) {
        // Сдвиг своей единицы рамок: у систем одной строки он может расти
        // от стыка к стыку — межсистемные зоны доращиваются так же, как
        // межстрочные (см. unitShiftsPx выше).
        const systemTopPx =
          rowTopPx + heightPx + ((unitShiftsPx[unitIndex + systemOrdinal] ?? 0) - rowShiftPx);
        // Полоса системы в px — до самого низкого текста стопки (№24), а без
        // текстов — до нижней струны; зазор строки текстов замыкает полосу
        // (TEXT_ROW_SPACING_CHARS, №32) — согласовано с emit.ts. Единственная
        // точка формулы: высота строки (№28), рамка полосы и низ полосы
        // выделенной колонки (№40, №35) замыкаются в одной точке.
        const stripHeightPx =
          (systemStripBottomChars(system, bottomStringYChars) + TEXT_ROW_SPACING_CHARS) * advancePx;
        // Рамка полосы системы (ТЗ этапа 7, Т1) — ПЕРЕД примитивами системы:
        // потребитель рисует список по порядку, пунктир ложится под контент.
        // Вертикаль рассчитана первым проходом (см. выше): рамка обнимает
        // краевые элементы колонки снаружи — глифы цифр (верх), нижнюю
        // струну/стопку текстов (низ) — с паддингом padPx; горизонталь —
        // центральный блок (общая для всех рамок документа,
        // frameXPx/frameWidthPx). Только в правке (№40): гейт тот же, что
        // у ручек — план чтения рамок не строит.
        if (includeRowHandles) {
          const frame = tabFrameRects.get(`${entry.lineId}#${systemOrdinal}`);
          if (frame === undefined) {
            throw new Error(
              `buildNotebookDrawPlan: не рассчитана рамка системы ${systemOrdinal} строки ${entry.lineId}`,
            );
          }
          prims.push(frame);
        }
        emitSystemPrimitives({
          out: prims,
          hitZones: zones,
          tabLayout: entry,
          system,
          columnsById,
          textsById,
          tuning: modelLine.tuning,
          topPx: systemTopPx,
          leftMarginPx,
          leftOffsetPx,
          advancePx,
          bottomStringYChars,
          selection: rowSelection,
        });
        heightPx += stripHeightPx;
      }
    } else {
      // Полоса текст-строк (№6, Т2а): члены едут БОК-О-БОК в одной ячейке
      // ряда — общая вертикаль (высота ячейки по самому высокому члену,
      // рассчитана первым проходом), у каждого своя рамка-сегмент и свой
      // перенос по ширине его сегмента. Перенос пропорциональным шрифтом —
      // единственная геометрическая забота рендеринга (ADR-0004 п. 4, №32);
      // вертикальный отступ (theme.textLinePaddingPx) опускает глифы от верха
      // слота и добавляется к высоте блока сверху и снизу. Центрирование —
      // внутри СЕГМЕНТА члена (Т2а §2, S7): ось + смещение долей; каждая
      // строка переноса центрируется по своей измеренной ширине (№7),
      // перепуск остаётся у левого края сегмента — max(0, …) страхует
      // вырожденно узкий блок (ADR-0004 п. 3).
      // Строки переноса рассчитаны первым проходом (textRowsByLine выше) —
      // wrapTextLine уже вызвана там, второй раз не зовём (№14).
      const memberRowsList: { lineId: EntityId; rows: readonly string[] }[] = [];
      let bandMaxRows = 0;
      for (const member of entry.members) {
        const rows = textRowsByLine.get(member.lineId);
        if (rows === undefined) {
          throw new Error(`buildNotebookDrawPlan: не рассчитан перенос строки ${member.lineId}`);
        }
        memberRowsList.push({ lineId: member.lineId, rows });
        // Высота ячейки — ЧИСЛА ПЕРВОГО ПРОХОДА (textRowCountByLine:
        // max(перенос, minRows), ревизия 2026-12-13): пересчёт по
        // rows.length расходился с рамками первого прохода, когда у члена
        // minRows больше строк переноса (пережилец после split+удаления
        // высокого соседа: пустой член с minRows=2) — курсор основного
        // прохода поднимал текст всех последующих строк над их рамками.
        // №14: оба прохода — одна детерминированная функция тех же входов.
        const memberRowsCount = textRowCountByLine[member.lineId] ?? rows.length;
        if (memberRowsCount > bandMaxRows) {
          bandMaxRows = memberRowsCount;
        }
      }
      // Высота блока — до эмиссии: рамки (ниже) строятся из той же
      // арифметики, что и таблица границ строк (№28).
      heightPx = bandMaxRows * textRowHeightPx + 2 * textLinePaddingPx;
      // Рамки полосы (ТЗ этапа 7, Т1) — ПЕРЕД строками переноса: пунктир
      // ложится под контент. Вертикаль рассчитана первым проходом (общая
      // на полосу); горизонталь каждого члена — его сегмент ± паддинг.
      // Только в правке (№40): гейт тот же, что у ручек.
      if (includeRowHandles) {
        for (const memberRows of memberRowsList) {
          const frame = textFrameRects.get(memberRows.lineId);
          if (frame === undefined) {
            throw new Error(
              `buildNotebookDrawPlan: не рассчитана рамка строки ${memberRows.lineId}`,
            );
          }
          prims.push(frame);
        }
      }
      for (const memberRows of memberRowsList) {
        const segment = textSegments.get(memberRows.lineId) ?? { offsetShare: 0, lengthShare: 1 };
        const segmentStartPx = axisXPx + segment.offsetShare * bandWidthPx;
        const segmentWidthPx = segment.lengthShare * bandWidthPx;
        memberRows.rows.forEach((rowText, rowIndex) => {
          const rowWidthPx = measurer.measureTextWidthPx(rowText);
          prims.push({
            kind: 'textRow',
            lineId: memberRows.lineId,
            rowIndex,
            text: rowText,
            xPx: segmentStartPx + Math.max(0, (segmentWidthPx - rowWidthPx) / 2),
            yPx: rowTopPx + textLinePaddingPx + rowIndex * textRowHeightPx,
          });
        });
      }
    }

    // Подсветка выделенной строки (Т2а S2): accent-пунктир + заливка ПОВЕРХ
    // контента своей строки — примитивы выделения идут после контентных (№40).
    // Геометрия — готовые рамки-якоря первого прохода: у таб-строки примитив
    // на каждую систему, у полосы (Т2а) — на каждый ВЫБРАННЫЙ член (выделение
    // хранит id строк-членов). Гейта rowHandles нет, как у подсветки
    // cell/column (прецедент опциональных входов): план чтения на экране
    // selection вообще не получает (смена режима чистит выделение, №40).
    if (selectedLineIds !== null) {
      if (entry.kind === 'tab') {
        if (selectedLineIds.has(entry.lineId)) {
          for (let systemOrdinal = 0; systemOrdinal < entry.systems.length; systemOrdinal++) {
            const frame = tabFrameRects.get(`${entry.lineId}#${systemOrdinal}`);
            if (frame === undefined) {
              throw new Error(
                `buildNotebookDrawPlan: не рассчитана рамка системы ${systemOrdinal} строки ${entry.lineId}`,
              );
            }
            prims.push(selectionRowBandFrameOf(frame));
          }
        }
      } else {
        for (const member of entry.members) {
          if (!selectedLineIds.has(member.lineId)) {
            continue;
          }
          const frame = textFrameRects.get(member.lineId);
          if (frame === undefined) {
            throw new Error(`buildNotebookDrawPlan: не рассчитана рамка строки ${member.lineId}`);
          }
          prims.push(selectionRowBandFrameOf(frame));
        }
      }
    }

    // Зоны захвата строки (ТЗ этапа 7 Т2): hit-геометрия лонг-тапа
    // контейнеров — по одной на КАЖДУЮ рамку. Таб-строка — по зоне на
    // систему: rect = прямоугольник рамки системы (tabFrameRects первого
    // прохода), lineId строки-владельца у всех зон один — захват в рамке
    // любой системы многосистемной строки — контейнер этой строки. Полоса
    // текст-строк — по зоне на ЧЛЕНА: своя рамка-сегмент — свой контейнер.
    // Прямоугольники — из карт рамок, новых измерений нет (№14). Только
    // в правке (№40): без захвата зонам нечего активировать.
    if (includeRowHandles) {
      if (entry.kind === 'tab') {
        const tabZones: RowFrameZone[] = [];
        for (const systemOrdinal of entry.systems.keys()) {
          const frame = tabFrameRects.get(`${entry.lineId}#${systemOrdinal}`);
          if (frame === undefined) {
            throw new Error(
              `buildNotebookDrawPlan: не рассчитана рамка системы ${systemOrdinal} строки ${entry.lineId}`,
            );
          }
          tabZones.push({
            lineId: entry.lineId,
            rect: {
              xPx: frame.xPx,
              yPx: frame.yPx,
              widthPx: frame.widthPx,
              heightPx: frame.heightPx,
            },
          });
        }
        rowFrameZonesByRow.push(tabZones);
        // Таб-строки рёбер не имеют (размер — только у текст-строк, Т2а S7):
        // пустая запись держит список синхронным со строками ленты (№28).
        resizeEdgeZonesByRow.push([]);
      } else {
        const memberZones = entry.members.map((member) => {
          const frame = textFrameRects.get(member.lineId);
          if (frame === undefined) {
            throw new Error(`buildNotebookDrawPlan: не рассчитана рамка строки ${member.lineId}`);
          }
          return {
            lineId: member.lineId,
            rect: {
              xPx: frame.xPx,
              yPx: frame.yPx,
              widthPx: frame.widthPx,
              heightPx: frame.heightPx,
            },
          };
        });
        rowFrameZonesByRow.push(memberZones);
        // Ручки правых рёбер сегментов членов (Т2а S7): кромка пунктира =
        // ось + правый край рамки члена (пунктир): у внутреннего ребра рамки
        // соседей сходятся без паддинга (одно физическое ребро, A4);
        // вертикаль зоны — рамка члена (общая вертикаль полосы). Левое
        // ребро зоны не получает: у члена у оси оно не тянется вовсе (A4),
        // внутренняя граница пары — та же кромка, что правое ребро левого
        // соседа, и обслуживается ЕГО ручкой (правая скользит с сохранением
        // длины). Зоны членов одной полосы — один список строки (№28).
        const memberEdgeZones = entry.members.map((member) => {
          const edgeFrame = textFrameRects.get(member.lineId);
          if (edgeFrame === undefined) {
            throw new Error(`buildNotebookDrawPlan: не рассчитана рамка строки ${member.lineId}`);
          }
          const segment = textSegments.get(member.lineId) ?? { offsetShare: 0, lengthShare: 1 };
          const segmentStartPx = axisXPx + segment.offsetShare * bandWidthPx;
          return {
            lineId: member.lineId,
            // Кромка = правый край рамки (пунктир, A4): у внутреннего ребра
            // рамки соседей сходятся без паддинга — зона стоит на общем
            // ребре; паддинг наружного правого ребра уже в самой рамке.
            xPx: edgeFrame.xPx + edgeFrame.widthPx,
            yPx: edgeFrame.yPx,
            heightPx: edgeFrame.heightPx,
            startPx: segmentStartPx,
            bandWidthPx,
            axisPx: axisXPx,
          };
        });
        resizeEdgeZonesByRow.push(memberEdgeZones);
      }
    } else {
      rowFrameZonesByRow.push([]);
      resizeEdgeZonesByRow.push([]);
    }

    // Синхронный счётчик единиц рамок (unitShiftsPx): у таб-строки — по
    // системе, у текст-строки — одна.
    unitIndex += entry.kind === 'tab' ? entry.systems.length : 1;

    rowPrimitives.push(prims);
    rowHitZones.push(zones);
    yCursorPx += heightPx;
  }

  // Окно (№28): срез строк ленты по абсолютным индексам; y-координаты и высота
  // документа остаются полными — окно режет примитивы, не геометрию (№28).
  // Зоны тапов режутся тем же окном: тап в строку за окном не выбирает цель —
  // она не отрисована (№28).
  const rowCount = rowPrimitives.length;
  const firstRow = clampRowIndex(options.window?.firstRow ?? 0, rowCount);
  const lastRow = clampRowIndex(options.window?.lastRow ?? rowCount - 1, rowCount);
  const primitives: DrawPrimitive[] = [];
  const hitZones: HitZone[] = [];
  if (rowCount > 0) {
    for (let index = firstRow; index <= lastRow; index += 1) {
      primitives.push(...rowPrimitives[index]);
      hitZones.push(...rowHitZones[index]);
    }
  }
  // Зоны захвата режутся тем же окном, что и примитивы (№36/Т2): срез по
  // строкам — все зоны строк окна (у таб-строки их по числу систем, у
  // полосы — по числу членов); инвертированное окно — пустой срез (slice
  // с концом меньше начала даёт []).
  const rowFrameZones = rowFrameZonesByRow.slice(firstRow, Math.max(lastRow + 1, firstRow)).flat();
  // Ручки рёбер (Т2а S7) режутся тем же окном, что и зоны захвата: зона
  // неотрисованной строки размер не активирует.
  const resizeEdgeHandles = resizeEdgeZonesByRow
    .slice(firstRow, Math.max(lastRow + 1, firstRow))
    .flat();

  // Закрывающая граница (№28): низ последней ЯЧЕЙКИ = высота документа
  // (сдвинутая геометрия, см. documentHeightPx — рост межстрочных зон);
  // хвост под последней рамкой (краевая зона ≥ 2·padPx минус её паддинг)
  // живёт внутри последней ячейки — зона «СОЗДАТЬ» низа документа (ТЗ
  // этапа 7 §11.3). Пустая лента → таблица [верхний отступ] = [heightPx]
  // (см. return ниже).
  rowOffsetsPx.push(documentHeightPx);

  return {
    primitives,
    hitZones,
    widthPx,
    // Полная высота: верхний отступ документа (№7, №32) входит один раз —
    // лента начинается с него, дальше — накопительная сумма строк (№28) с
    // доращиванием межстрочных зон до паддинга рамок (ревизия Т1 №2).
    heightPx: documentHeightPx,
    rowOffsetsPx,
    rowLineIds,
    rowMemberIds,
    textRowCountByLine,
    rowFrameZones,
    resizeEdgeHandles,
  };
}

/**
 * Полный план одним вызовом (4-й тур ревью этапа 6, находка 2): единственная
 * точка сборки «layoutNotebook по ширине полосы → buildNotebookDrawPlan».
 * Потребители — канва (план картинки) и экран (жестовой двойник плана, №14):
 * общие входы совпадают by construction — расхождение геометрии документа
 * между картинкой и решениями жестов исключено кодом, а не соглашением-«пином»
 * о повторении входов. Осознанные отличия планов — опциональные поля входа:
 * selection (подсветка примитивов — только канва) и rowHandles (канва строит
 * зоны захвата только в правке, №40; имя опции историческое — №36). Окно полный план не несёт — этот вход
 * у строителя здесь исключён (срез делает applyDrawWindow, №28).
 */
export function buildFullDrawPlan(
  notebook: Notebook,
  input: Omit<DrawPlanOptions, 'window'>,
): NotebookDrawPlan {
  const layout = layoutNotebook(notebook, {
    widthChars: layoutTargetWidthChars(input.widthPx, input.advancePx, input.theme),
  });
  return buildNotebookDrawPlan(notebook, layout, input);
}

/** Состояние вьюпорта для перевода прокрутки в окно отрисовки (№28). */
export interface DrawWindowViewport {
  /** Верх видимой области в координатах документа, px (contentOffset.y). */
  readonly scrollYPx: number;
  /** Высота видимой области, px. */
  readonly viewportHeightPx: number;
  /**
   * Запас окна в обе стороны, px (№28; размер — решение вызывающей стороны):
   * быстрые броски прокрутки попадают в уже отрисованный запас, а не в пустоту.
   */
  readonly marginPx: number;
}

/**
 * Перевод состояния прокрутки в окно отрисовки (№28): строки ленты,
 * пересекающие полосу [scrollY − margin, scrollY + viewport + margin] —
 * видимые строки плюс запас. Чистая функция над таблицей границ строк плана
 * (rowOffsetsPx — всегда полная, окном не режется). Детерминирована; тотальна:
 * строки ленты не пересекаются, вырожденные входы дают крайние значения —
 * прокрутка/высота вне документа сжимаются к краям, пустая лента или полоса
 * между строками дают инвертированное окно {0, −1} — пустой срез (№28),
 * NaN в любом поле даёт полное окно (сравнения «≤/≥» с NaN ложны —
 * безопасный fallback на весь документ).
 */
export function computeDrawWindow(
  rowOffsetsPx: readonly number[],
  viewport: DrawWindowViewport,
): DrawWindow {
  const rowCount = Math.max(rowOffsetsPx.length - 1, 0);
  const bandTopPx = viewport.scrollYPx - viewport.marginPx;
  const bandBottomPx = viewport.scrollYPx + viewport.viewportHeightPx + viewport.marginPx;
  let firstRow = -1;
  let lastRow = -2;
  for (let index = 0; index < rowCount; index += 1) {
    // Строки идут топ-даун без пересечений: нижняя граница строки выше полосы —
    // строка раньше окна; верхняя граница ниже полосы — строки дальше все вне окна.
    if (rowOffsetsPx[index + 1] <= bandTopPx) {
      continue;
    }
    if (rowOffsetsPx[index] >= bandBottomPx) {
      break;
    }
    if (firstRow < 0) {
      firstRow = index;
    }
    lastRow = index;
  }
  if (firstRow < 0) {
    return { firstRow: 0, lastRow: -1 };
  }
  return { firstRow, lastRow };
}

/**
 * Срез готового плана по окну (№28): примитивы и зоны тапа строк окна — при
 * полной геометрии (heightPx, rowOffsetsPx, rowLineIds не тронуты). Семантика
 * среза та же, что у опции window в buildNotebookDrawPlan: индексы
 * обрезаются по границам ленты, инвертированное окно — пустой срез. Потребитель
 * — канва: полный план строится один раз на изменение контента, срез по окну
 * пересобирается на каждый кадр прокрутки без повторного прохода layout/плана
 * (№28). Детерминированная функция тех же входов (№14).
 */
export function applyDrawWindow(plan: NotebookDrawPlan, window: DrawWindow): NotebookDrawPlan {
  const rowCount = plan.rowLineIds.length;
  const firstRow = clampRowIndex(window.firstRow, rowCount);
  const lastRow = clampRowIndex(window.lastRow, rowCount);
  if (lastRow < firstRow) {
    return {
      primitives: [],
      hitZones: [],
      widthPx: plan.widthPx,
      heightPx: plan.heightPx,
      rowOffsetsPx: plan.rowOffsetsPx,
      rowLineIds: plan.rowLineIds,
      rowMemberIds: plan.rowMemberIds,
      textRowCountByLine: plan.textRowCountByLine,
      rowFrameZones: [],
      resizeEdgeHandles: [],
    };
  }
  const visibleLineIds = new Set<EntityId>();
  for (let index = firstRow; index <= lastRow; index += 1) {
    // Видимые id (Т2а): id строки ряда (у полосы — id полосы) ПЛЮС id её
    // членов — примитивы членов (рамки, перенос, выделение) и зоны захвата
    // несут СВОИ id, id полосы несёт метка ряда.
    const rowId = plan.rowLineIds[index];
    if (rowId !== undefined) {
      visibleLineIds.add(rowId);
    }
    for (const memberId of plan.rowMemberIds[index] ?? []) {
      visibleLineIds.add(memberId);
    }
  }
  return {
    primitives: plan.primitives.filter((primitive) => visibleLineIds.has(primitive.lineId)),
    hitZones: plan.hitZones.filter((zone) => visibleLineIds.has(zone.target.lineId)),
    widthPx: plan.widthPx,
    heightPx: plan.heightPx,
    rowOffsetsPx: plan.rowOffsetsPx,
    rowLineIds: plan.rowLineIds,
    rowMemberIds: plan.rowMemberIds,
    textRowCountByLine: plan.textRowCountByLine,
    rowFrameZones: plan.rowFrameZones.filter((zone) => visibleLineIds.has(zone.lineId)),
    resizeEdgeHandles: plan.resizeEdgeHandles.filter((zone) => visibleLineIds.has(zone.lineId)),
  };
}

/**
 * Срез плана захваченной строки для превью drag'а (№36): окно по одной строке
 * ленты (applyDrawWindow). Потребитель — экран (EditorScreen,
 * сборка Skia-картинки превью). Чистая функция тех же входов (№14): план не
 * мутируется, геометрия (высота, таблицы строк) остаётся полной — та же
 * семантика среза, что у applyDrawWindow (№28); тестируется без Skia и
 * без Entry-цепочки экрана — превью определяется планом, а не картинкой.
 */
export function dragPreviewSliceOfPlan(plan: NotebookDrawPlan, rowIndex: number): NotebookDrawPlan {
  return applyDrawWindow(plan, { firstRow: rowIndex, lastRow: rowIndex });
}

/**
 * Исключение строки из готового плана (ТЗ этапа 7 Т3 «оригинал исчезает»):
 * захваченный контейнер drag'а выбрасывается из примитивов, зон тапа и зон
 * захвата — оригинал не рисуется в документе, пока «на пальце» живёт
 * плавающее превью (дети канвы). Фильтр по lineId, как у среза окна
 * (applyDrawWindow): у таб-строки lineId несут ВСЕ её примитивы и рамки
 * всех систем — строка исчезает целиком; у члена полосы — его рамка-сегмент,
 * перенос и зона/ручка ребра — соседние члены остаются. Геометрия не тронута
 * (№28): высота, таблицы строк/членов и число строк переноса — полные, канва
 * не меняет размер — восстановление отрисовки после отмены/drop'а — без
 * ре-лейаута. Потребитель — канва: срез окна плюс исключение захваченной
 * строки; зоны скрытой строки молчат (hit-test и worklet-скан отвечают
 * пустотой — план их не несёт). Чистая детерминированная функция тех же
 * входов (№14); вход не мутируется.
 */
export function hideLineOfPlan(plan: NotebookDrawPlan, lineId: EntityId): NotebookDrawPlan {
  return {
    primitives: plan.primitives.filter((primitive) => primitive.lineId !== lineId),
    hitZones: plan.hitZones.filter((zone) => zone.target.lineId !== lineId),
    widthPx: plan.widthPx,
    heightPx: plan.heightPx,
    rowOffsetsPx: plan.rowOffsetsPx,
    rowLineIds: plan.rowLineIds,
    rowMemberIds: plan.rowMemberIds,
    textRowCountByLine: plan.textRowCountByLine,
    rowFrameZones: plan.rowFrameZones.filter((zone) => zone.lineId !== lineId),
    resizeEdgeHandles: plan.resizeEdgeHandles.filter((zone) => zone.lineId !== lineId),
  };
}
