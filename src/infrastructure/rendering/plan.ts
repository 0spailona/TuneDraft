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

import type { Column, EntityId, Notebook, TabLine } from '../../domain/tabulature/types';
import { layoutNotebook, TEXT_ROW_SPACING_CHARS } from '../../domain/layout-engine';
import type { LaidOutSystem, NotebookLayout, TabLineLayout } from '../../domain/layout-engine';
import type { Theme } from './theme';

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
  /** Индекс струны: 0 — верхняя (E1 в v1, №2). */
  readonly stringIndex: number;
  /** Левый край линии: отступ под ключ (№36) + единый сдвиг центрирования (№23). */
  readonly xPx: number;
  /** y линии струны: верх системы + stringYChars[stringIndex] · advance (№2). */
  readonly yPx: number;
  /** Ширина полосы системы: widthChars системы из layout · advance (№20). */
  readonly widthPx: number;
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
 * Басовый ключ 𝄢 в левом отступе каждой системы (№36): прямоугольник отступа,
 * в котором рендерер центрирует глиф; на экране зона ключа — ещё и ручка drag
 * строки (№36, забота рендерера/жестов, не плана).
 */
export interface ClefPrimitive {
  readonly kind: 'clef';
  readonly lineId: EntityId;
  readonly systemIndex: number;
  /** Левый край отступа: единый сдвиг центрирования блока (№23), у всех систем один. */
  readonly xPx: number;
  /** Верх прямоугольника: верх системы (линия первой струны). */
  readonly yPx: number;
  /** Ширина отступа: theme.clefMarginChars · advance (№36, №32). */
  readonly widthPx: number;
  /** Высота: от первой до последней струны системы. */
  readonly heightPx: number;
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
 * Метка ручки текст-строки (№36): постоянный микро-аффорданс ручки drag/удаления
 * в правке — тонкая вертикальная метка в жёлобе документа на всю высоту строки.
 * Роль цвета назначена темой («серые ручки», muted — синий занят семантикой
 * выделения №40, красный — чертами/корзиной №18/№36); толщина —
 * theme.lineThickness.textLineHandle. Чисто визуальная: в HitZone и rowHandles
 * не попадает — ручка остаётся отдельной hit-геометрией (№36), метка на жесты
 * не влияет. Строится только в правке: план чтения (rowHandles: false, №40)
 * метки не несёт — как и сами ручки. В превью захваченной строки метка
 * не попадает: поверх рисуется полноширинная полоска экрана (№36), дубли
 * геометрии в картинке превью нет (фильтр потребителя — EditorScreen).
 */
export interface TextRowHandleLabelPrimitive {
  readonly kind: 'textRowHandleLabel';
  readonly lineId: EntityId;
  /** Левый край метки: жёлоб документа — сдвиг центрирования (№23), как у ручки. */
  readonly xPx: number;
  /** Верх метки: верх текст-строки. */
  readonly yPx: number;
  /** Толщина: theme.lineThickness.textLineHandle (№32, №36). */
  readonly widthPx: number;
  /** Высота: высота блока текст-строки (вся строка ленты, как у ручки-зоны). */
  readonly heightPx: number;
}

/**
 * Пунктирная рамка полосы строки (ТЗ этапа 7, Т1): аффорданс области драга в
 * правке — прямоугольник полосы (система таб-строки или текст-строка целиком).
 * ЦЕНТРАЛЬНЫЙ БЛОК (термин продукта, ревизия Т1 №2): рамки всех строк — это
 * ширина таб-строки (полоса «отступ под ключ + струны»), обнесённая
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
 * Параметры штриха — theme.rowFrame, цвет штрихов — colors.muted (ревью Д1).
 * Чисто визуальная: в HitZone и rowHandles не попадает — зоны захвата полосы
 * (ТЗ этапа 7 Т2, лонг-тап) — отдельная hit-геометрия по образцу rowHandles
 * (№36), рамка на жесты не влияет. Рисуется ПОД контентом своей строки: план
 * кладёт рамку раньше примитивов системы/строки — порядок списка примитивов и
 * есть порядок отрисовки потребителя (№14). Только в правке: план чтения
 * (rowHandles: false, №40) рамок не несёт — гейт тот же, что у ручек.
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
  /** Верх рамки: верх контента строки − padTop (min(padPx, доля зоны сверху)). */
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

/** Выделение — ячейка, колонка или диапазон колонок (№5, №35, №36). */
export type SelectionTarget = CellTarget | ColumnTarget | ColumnRangeTarget;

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

/** Примитив плана — один из видов ниже; рендерер диспатчит по kind. */
export type DrawPrimitive =
  | StringLinePrimitive
  | FretDigitPrimitive
  | BarlinePrimitive
  | ColumnTextPrimitive
  | ClefPrimitive
  | TextRowPrimitive
  | TextRowHandleLabelPrimitive
  | RowBandFramePrimitive
  | SelectionCellFramePrimitive
  | SelectionColumnBandPrimitive;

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
   * Границы строк ленты в px документа (№28): строка i занимает
   * [rowOffsetsPx[i], rowOffsetsPx[i + 1]); длина — rowCount + 1, первый
   * элемент — верхний отступ документа (№7), последний равен heightPx.
   * Окно таблицу не режет: перевод прокрутки в окно (computeDrawWindow)
   * работает по полной геометрии при любом срезе примитивов.
   */
  readonly rowOffsetsPx: readonly number[];
  /**
   * Строка ленты (lineId) по индексу строки (№28) — выровнено с началом
   * rowOffsetsPx: строке i отвечают [rowOffsetsPx[i], rowOffsetsPx[i + 1])
   * и rowLineIds[i]. Срез окна (applyDrawWindow) фильтрует примитивы и зоны
   * по lineId — ровно та семантика, что у среза строк в buildNotebookDrawPlan.
   */
  readonly rowLineIds: readonly EntityId[];
  /**
   * Ручки строк ленты (№36): hit-зоны начала строки в px документа — по одной
   * на КАЖДУЮ систему таб-строки (ключ 𝄢 любой системы — ручка своей строки:
   * drag/удаление работают от 𝄢 второй и дальнейших систем тоже) и по одной
   * на текст-строку (полоска левого отступа на всю высоту строки; визуально
   * проявляется при захвате — забота жестового слоя экрана, план даёт
   * только hit-геометрию). Порядок списка — порядок построения ленты;
   * «первая содержащая» в hit-тестах однозначна — зоны не пересекаются.
   * Потребители — hitTestRowHandle (hit-test.ts) и пан-жест канвы (№36).
   * Срез окна режет зоны по lineId вместе с примитивами: ручка
   * неотрисованной строки drag не активирует. Ручки есть только в правке
   * (№40): план чтения (DrawPlanOptions.rowHandles: false) несёт пустой
   * список — без drag-жестов ручкам нечего активировать.
   */
  readonly rowHandles: readonly RowHandleZone[];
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
 * Минимальная ширина hit-зоны ручки строки (№36) в логических px: эффективная
 * зона касания ручки — ключа 𝄢 таб-строки и полоски текст-строки — не уже
 * 48 px независимо от advance (отступ под ключ в символах, №32, на мелком
 * advance даёт меньше 48). Отрисовка зону не читает: шире становится только
 * hit-прямоугольник drag'а, примитивы (включая сам ключ) байт-в-байт те же.
 */
export const MIN_ROW_HANDLE_WIDTH_PX = 48;

/**
 * Ручка строки ленты (№36): hit-зона drag/удаления в начале строки — ключ 𝄢
 * одной из систем таб-строки или полоска левого отступа текст-строки.
 * «Начало строки» для обоих видов — вертикальная полоса, прижатая к жёлобу
 * документа (№23): x = leftOffsetPx (на узких экранах жёлоб схлопывается в
 * левый край канвы), ширина — отступ под ключ (theme.clefMarginChars, №36),
 * но не уже MIN_ROW_HANDLE_WIDTH_PX — при узком отступе зона выдаётся вправо
 * за ключ. У таб-строки полоса — прямоугольник ключа СВОЕЙ системы, до
 * минимума касания, поэтому строка на нескольких системах несёт по ручке на
 * систему — все зоны одной строки несут один lineId и не пересекаются
 * (системы стекаются вертикально). У текст-строки полоса — на всю высоту
 * строки ленты. Прямоугольник — из того же детерминированного перевода, что
 * и примитивы (№14).
 */
export interface RowHandleZone {
  /** Строка ленты, которой владеет ручка. */
  readonly lineId: EntityId;
  /** Вид строки: 'tab' — ручка-ключ 𝄢, 'text' — ручка-полоска. */
  readonly kind: 'tab' | 'text';
  /** Прямоугольник ручки в px документа. */
  readonly rect: PxRect;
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
  /** Зашитая тема MVP (№32): отступ ключа и высота строки текст-строк. */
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
  /** Окно отрисовки (№28); не задано — план строится на всю ленту. */
  readonly window?: DrawWindow;
  /**
   * Выделение (№40): примитивы подсветки выбранной ячейки/колонки (№35).
   * Не задано — примитивов выделения нет, план идентичен прежнему выводу
   * (кроме новой, пустой, зоны тапов hitZones — она не примитив).
   */
  readonly selection?: SelectionTarget;
  /**
   * Ручки строк (№36) в плане: hit-геометрия drag/удаления — только в правке
   * (№40). Не задано или true — ручки строятся; false — план без ручек
   * (чтение): drag-жестов нет, ручкам нечего активировать —
   * hitTestRowHandle отвечает null, worklet-скан канвы находит пустоту.
   * Вместе с ручками гейтятся и визуальные аффордансы правки: метка ручки
   * текст-строки (textRowHandleLabel, №36) и пунктирная рамка полосы строки
   * (rowBandFrame, ТЗ этапа 7 Т1) — чтение не несёт ни ручек, ни меток, ни
   * рамок. Само имя опции — историческое (№36), переименование не входило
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
  /** Абсолютный верх системы в документе, px. */
  readonly topPx: number;
  /** Левый отступ под ключ (theme.clefMarginChars · advance, №36). */
  readonly leftMarginPx: number;
  /**
   * Единый сдвиг центрирования всех таб-систем документа (№23, №7): блок
   * «отступ ключа + полоса системы» центрируется в widthPx. Одинаков для
   * всех систем (полоса у систем одна — widthChars из MEASURE, №20).
   */
  readonly leftOffsetPx: number;
  readonly advancePx: number;
  /** y нижней струны системы от её верха, в символах (строк струн ≥ 1, №2). */
  readonly bottomStringYChars: number;
  /**
   * Выделение (№40), если оно относится к этой таб-строке: подсветка выбранной
   * ячейки/колонки рисуется в системе, где лежит целевая колонка (колонка
   * не рвётся между системами — перенос по тактам, №18).
   */
  readonly selection?: SelectionTarget;
}

/**
 * Перенос текста текст-строки по ширине оси набора (№6, ADR-0004 п. 4):
 * жадная укладка слов — слово добавляется к строке, пока measurer укладывает
 * его в ось; не влезло — строка закрывается. Одиночное слово шире оси уходит
 * строкой целиком (перепуск допустим — по аналогии с тактом шире полосы,
 * ADR-0004 п. 3; резать слово план не имеет права — №24 о запрете тихой
 * обрезки). Пустой текст — одна пустая строка. Разделитель слов — любая
 * пробельная подпоследовательность (ADR-0005 п. 5): переводы строк и
 * табуляции считаются обычными пробелами — текст-строка в MVP это один
 * текучий абзац, явная многострочность модели на рендер не проносится.
 * Детерминировано: никаких срезов по-другому.
 */
export function wrapTextLine(
  text: string,
  areaWidthPx: number,
  measurer: TextLineMeasurer,
): string[] {
  const words = text.split(/\s+/).filter((word) => word.length > 0);
  if (words.length === 0) {
    return [''];
  }
  const rows: string[] = [];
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
  return rows;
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
 * Примитивы одной системы (№20): ключ в левом отступе (№36), линии струн по
 * y из layout (№2), цифры на пересечениях струна×колонка с центрированием,
 * черта — вертикаль через все струны (kind из модели по columnId, №18), тексты
 * колонок — стопкой под нижней струной, x = x колонки-владельца (№24).
 * Порядок примитивов детерминирован: ключ, струны, колонки слева направо,
 * тексты стопки по порядку layout (№14).
 */
function emitSystemPrimitives(input: SystemPrimitivesInput): void {
  const {
    out,
    hitZones,
    tabLayout,
    system,
    columnsById,
    textsById,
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

  // Ключ 𝄢 (№36): прямоугольник левого отступа каждой системы; левый край —
  // единый сдвиг центрирования блока «отступ + полоса» (№23, №7).
  out.push({
    kind: 'clef',
    lineId,
    systemIndex: system.index,
    xPx: leftOffsetPx,
    yPx: topPx,
    widthPx: leftMarginPx,
    heightPx: bottomStringYPx,
  });

  // Линии струн (№2): y из layout — stringYChars выводится из tuning модели.
  tabLayout.stringYChars.forEach((yChars, stringIndex) => {
    out.push({
      kind: 'stringLine',
      lineId,
      systemIndex: system.index,
      stringIndex,
      xPx: leftOffsetPx + leftMarginPx,
      yPx: topPx + yChars * advancePx,
      widthPx: system.widthChars * advancePx,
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
      const yChars = tabLayout.stringYChars[note.stringIndex];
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
  // символ над первой струной системы (заголовок, №35) — и по ячейке на каждое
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
    tabLayout.stringYChars.forEach((yChars, stringIndex) => {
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
        target: { kind: 'cell', lineId, columnId: column.columnId, stringIndex },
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
      const yChars = tabLayout.stringYChars[selection.stringIndex];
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
 *   и ручки строк (№36; №40 — в чтении rowHandles: false)
 * @returns план с px-примитивами и полной высотой документа
 */
/**
 * Единица вертикали рамок (ревизия Т1 по скриншоту устройства): система
 * таб-строки или текст-строка целиком — то, что обнимает одна пунктирная
 * рамка. Границы контента — в px БАЗОВОЙ геометрии (до доращивания зон);
 * сдвиг единиц вниз — unitShiftsPx, применяется и к рамкам, и к контенту.
 */
interface RowUnitBounds {
  /** Строка ленты — владелец. */
  readonly lineId: EntityId;
  /** Порядковый номер системы внутри строки; у текст-строки — null. */
  readonly systemOrdinal: number | null;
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
  // Ручки строк — hit-геометрия drag/удаления, а drag существует только в
  // правке (№40): чтение строит план без ручек (rowHandles: false).
  const includeRowHandles = options.rowHandles !== false;
  const leftMarginPx = theme.clefMarginChars * advancePx;
  // Ширина hit-зоны ручки (№36): отступ под ключ, но не уже 48 лог. px —
  // при узком отступе зона выдаётся вправо за ключ. Отрисовка зону не читает:
  // это hit-геометрия drag'а, а не примитив (№36) — ключ рисуется по-прежнему
  // точно в свой отступ.
  const rowHandleWidthPx = Math.max(leftMarginPx, MIN_ROW_HANDLE_WIDTH_PX);
  const textRowHeightPx = theme.fonts.textLine.lineHeight;
  const textLinePaddingPx = theme.textLinePaddingPx;
  // Толщина метки ручки текст-строки (№36): та же тема, что у полоски захвата.
  const handleLabelThicknessPx = theme.lineThickness.textLineHandle;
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
  // ширина таб-полосы ± padPx со всех сторон. Блок «отступ под ключ + полоса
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
  // строк не меняются — растёт зона МЕЖДУ строками, rowOffsetsPx и весь
  // контент едут вниз согласованно).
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
      const rows = wrapTextLine(entry.text, bandWidthPx, measurer);
      textRowsByLine.set(entry.lineId, rows);
      const contentTopPx = frameCursorPx + textLinePaddingPx;
      units.push({
        lineId: entry.lineId,
        systemOrdinal: null,
        contentTopPx,
        contentBottomPx: contentTopPx + rows.length * textRowHeightPx,
      });
      frameCursorPx += rows.length * textRowHeightPx + 2 * textLinePaddingPx;
    }
  }
  // Низ документа (база): конец последнего слота (та же сумма, №28); рамка
  // последней строки может дотянуться в свободную зону под контентом.
  const baseDocumentHeightPx = frameCursorPx;

  // ── Рост межстрочных зон (ревизия Т1 №2, «центральный блок») ────────────
  // Чтобы паддинг padPx держался СО ВСЕХ СТОРОН при зазоре minGapPx между
  // рамками соседних строк, зона между контентами соседних единиц должна
  // быть ≥ 2·padPx + minGapPx; нижняя краевая зона документа — ≥ 2·padPx
  // (краевой паддинг = половина зоны; верхнее поле documentTopPaddingPx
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
    lastUnit === undefined ? 0 : Math.max(0, 2 * rowFramePadPx - baseBottomZonePx);
  const documentHeightPx = baseDocumentHeightPx + shiftAccumPx + bottomGrowthPx;

  // Вертикали рамок (на сдвинутой геометрии): интерьерная сторона забирает
  // min(padPx, (зона − minGapPx)/2) — при доращенных зонах (≥ 2·padPx +
  // minGapPx) паддинг равен padPx ровно, зазор между рамками соседних строк
  // ≥ minGapPx, рамки не пересекаются и не касаются контента соседей;
  // краевые стороны (верх первой / низ последней единицы) — min(padPx,
  // зона/2). Семантика едина для таб- и текст-строк.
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
    const frame: RowBandFramePrimitive = {
      kind: 'rowBandFrame',
      lineId: unit.lineId,
      xPx: frameXPx,
      yPx: topPx - padTopPx,
      widthPx: frameWidthPx,
      heightPx: bottomPx - topPx + padTopPx + padBottomPx,
    };
    if (unit.systemOrdinal === null) {
      textFrameRects.set(unit.lineId, frame);
    } else {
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
  // стороны до цикла — по ВСЕМ видам строк ленты: таб-строкам И текст-строкам.
  // Без сверки поведение асимметрично: строка layout без модели — таб-строка
  // падает throw'ом в цикле, а текст-строка молча отрисовалась бы устаревшей;
  // строка модели без layout молча выпадает из плана (цикл идёт по
  // layout.ribbon) — тихая порча вывода. Одно invariant-сообщение называет
  // обе стороны расхождения; сверка дешёвая — два прохода по множествам id,
  // без роста сложности цикла.
  const modelLineIds = new Set<EntityId>();
  for (const line of notebook.lines) {
    modelLineIds.add(line.id);
  }
  const layoutLineIds = new Set<EntityId>();
  for (const entry of layout.ribbon) {
    layoutLineIds.add(entry.lineId);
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
  // Ручки строк (№36): по одной на КАЖДУЮ систему таб-строки (ключ 𝄢 любой
  // системы — ручка своей строки) и одной на текст-строку; выровнено с
  // rowOffsetsPx — см. RowHandleZone. Собирается по ВСЕЙ ленте: окно режет
  // срезом ниже. Только в правке (№40): includeRowHandles === false — список
  // пуст.
  const rowHandleZonesByRow: RowHandleZone[][] = [];
  // Таблица границ строк (№28): rowOffsets[i] — верх строки i, последний
  // элемент — низ последней строки (= высота документа). Собирается всегда
  // по ВСЕЙ ленте: окно ниже режет примитивы, таблицу — никогда.
  const rowOffsetsPx: number[] = [];
  const rowLineIds: EntityId[] = [];
  // Поля «тетради» (№7): лента начинается с верхнего отступа документа (№32,
  // theme.documentTopPaddingPx) — зазор между статус-баром/краем и первой строкой.
  let yCursorPx = documentTopPaddingPx;
  // Индекс единицы рамок (RowUnitBounds), синхронный с этим проходом: сдвиги
  // межстрочных зон (unitShiftsPx, первый проход) применяются к rowOffsetsPx
  // и всем y-координатам — та же арифметика, что при расчёте рамок (№14).
  let unitIndex = 0;

  for (const entry of layout.ribbon) {
    const rowTopPx = yCursorPx + (unitShiftsPx[unitIndex] ?? 0);
    rowOffsetsPx.push(rowTopPx);
    rowLineIds.push(entry.lineId);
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
        options.selection?.lineId === entry.lineId ? options.selection : undefined;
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
      // Текст-строка (№6): перенос пропорциональным шрифтом — единственная
      // геометрическая забота рендеринга (ADR-0004 п. 4, №32). Вертикальный
      // отступ (theme.textLinePaddingPx) опускает глифы от верха слота и
      // добавляется к высоте блока сверху и снизу: первая/последняя строка
      // переноса не прилипают к контенту соседних строк ленты. Перенос и
      // центрирование — по ширине таб-полосы (frameWidthPx = bandWidthPx,
      // центральный блок, ревизия Т1 №2): текст живёт внутри пунктира, та же
      // колонка, что у таб-систем (на производственной ёмкости центр полосы
      // совпадает с центром оси — значения x не меняются).
      // Каждая строка переноса центрируется по своей измеренной ширине (№7):
      // строка на всю полосу и перепуск (слово шире полосы, ADR-0004 п. 3)
      // остаются у левого края блока — max(0, …) страхует вырожденно узкий
      // блок.
      // Строки переноса рассчитаны первым проходом (textRowsByLine выше) —
      // wrapTextLine уже вызвана там, второй раз не зовём (№14).
      const rows = textRowsByLine.get(entry.lineId);
      if (rows === undefined) {
        throw new Error(`buildNotebookDrawPlan: не рассчитан перенос строки ${entry.lineId}`);
      }
      // Высота блока — до эмиссии: рамка полосы (ниже) строится из той же
      // арифметики, что и таблица границ строк (№28).
      heightPx = rows.length * textRowHeightPx + 2 * textLinePaddingPx;
      // Рамка полосы текст-строки (ТЗ этапа 7, Т1) — ПЕРЕД строками переноса:
      // пунктир ложится под контент. Вертикаль рассчитана первым проходом
      // (см. выше): рамка обнимает блок переноса снаружи с паддингом padPx;
      // горизонталь — общая со всеми рамками документа (frameXPx/frameWidthPx
      // = центральный блок). Только в правке (№40): гейт тот же, что у ручек.
      if (includeRowHandles) {
        const frame = textFrameRects.get(entry.lineId);
        if (frame === undefined) {
          throw new Error(`buildNotebookDrawPlan: не рассчитана рамка строки ${entry.lineId}`);
        }
        prims.push(frame);
      }
      rows.forEach((rowText, rowIndex) => {
        const rowWidthPx = measurer.measureTextWidthPx(rowText);
        prims.push({
          kind: 'textRow',
          lineId: entry.lineId,
          rowIndex,
          text: rowText,
          xPx: frameXPx + Math.max(0, (frameWidthPx - rowWidthPx) / 2),
          yPx: rowTopPx + textLinePaddingPx + rowIndex * textRowHeightPx,
        });
      });
    }

    // Ручки строки (№36): hit-геометрия начала строки. Таб-строка — по
    // прямоугольнику ключа КАЖДОЙ системы (примитивы уже посчитаны — план
    // не дублирует их арифметику), растянутому до минимума касания
    // rowHandleWidthPx: якорь — жёлоб документа (clef.xPx = leftOffsetPx,
    // №23), y и высота — от ключа; drag/удаление работают от 𝄢 любой системы
    // строки, все зоны несут один lineId. Текст-строка — та же полоса (тот же
    // жёлоб) на всю высоту строки. Шире отступа зона только при отступе
    // меньше минимума (выдача вправо) — отрисовку это не трогает: ручка —
    // hit-геометрия, не примитив. Только в правке (№40): без drag-жестов
    // ручкам нечего активировать.
    if (includeRowHandles) {
      if (entry.kind === 'tab') {
        const clefs = prims.filter((p): p is ClefPrimitive => p.kind === 'clef');
        if (clefs.length === 0) {
          throw new Error(`buildNotebookDrawPlan: у таб-строки ${entry.lineId} нет ключа-ручки`);
        }
        rowHandleZonesByRow.push(
          clefs.map((clef) => ({
            lineId: entry.lineId,
            kind: 'tab' as const,
            rect: {
              xPx: leftOffsetPx,
              yPx: clef.yPx,
              widthPx: rowHandleWidthPx,
              heightPx: clef.heightPx,
            },
          })),
        );
      } else {
        rowHandleZonesByRow.push([
          {
            lineId: entry.lineId,
            kind: 'text',
            rect: {
              xPx: leftOffsetPx,
              yPx: rowTopPx,
              widthPx: rowHandleWidthPx,
              heightPx,
            },
          },
        ]);
        // Метка ручки текст-строки (№36): постоянный микро-аффорданс ручки
        // в правке — тонкая вертикаль метки в жёлобе (якорь тот же, что у
        // ручки-зоны: leftOffsetPx, №23) на всю высоту строки. Чисто
        // визуальная: зона выше — hit-геометрия, метка — примитив рядом;
        // в HitZone и rowHandles она не попадает. Только в правке (№40):
        // в чтении ручек нет — и метке нечего обозначать.
        prims.push({
          kind: 'textRowHandleLabel',
          lineId: entry.lineId,
          xPx: leftOffsetPx,
          yPx: rowTopPx,
          widthPx: handleLabelThicknessPx,
          heightPx,
        });
      }
    } else {
      rowHandleZonesByRow.push([]);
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
  // Ручки режутся тем же окном, что и примитивы (№36): срез по строкам — все
  // зоны строк окна (у таб-строки их по числу систем); инвертированное окно —
  // пустой срез (slice с концом меньше начала даёт []).
  const rowHandles = rowHandleZonesByRow.slice(firstRow, Math.max(lastRow + 1, firstRow)).flat();

  // Закрывающая граница (№28): низ последней строки = высота документа
  // (сдвинутая геометрия, см. documentHeightPx — рост межстрочных зон);
  // пустая лента → таблица [верхний отступ] = [heightPx] (см. return ниже).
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
    rowHandles,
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
 * ручки только в правке, №40). Окно полный план не несёт — этот вход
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
      rowHandles: [],
    };
  }
  const visibleLineIds = new Set<EntityId>(plan.rowLineIds.slice(firstRow, lastRow + 1));
  return {
    primitives: plan.primitives.filter((primitive) => visibleLineIds.has(primitive.lineId)),
    hitZones: plan.hitZones.filter((zone) => visibleLineIds.has(zone.target.lineId)),
    widthPx: plan.widthPx,
    heightPx: plan.heightPx,
    rowOffsetsPx: plan.rowOffsetsPx,
    rowLineIds: plan.rowLineIds,
    rowHandles: plan.rowHandles.filter((handle) => visibleLineIds.has(handle.lineId)),
  };
}

/**
 * Срез плана захваченной строки для превью drag'а (№36): окно по одной строке
 * ленты (applyDrawWindow) БЕЗ меток ручек текст-строк — при захвате поверх
 * картинки рисуется полноширинная полоска экрана (stripBar, №36), и тонкая
 * метка в превью была бы дублем под ней. Потребитель — экран (EditorScreen,
 * сборка Skia-картинки превью). Чистая функция тех же входов (№14): план не
 * мутируется, геометрия (высота, таблицы строк) остаётся полной — та же
 * семантика среза, что у applyDrawWindow (№28); тестируется без Skia и
 * без Entry-цепочки экрана — превью определяется планом, а не картинкой.
 */
export function dragPreviewSliceOfPlan(plan: NotebookDrawPlan, rowIndex: number): NotebookDrawPlan {
  const windowed = applyDrawWindow(plan, { firstRow: rowIndex, lastRow: rowIndex });
  return {
    ...windowed,
    primitives: windowed.primitives.filter((primitive) => primitive.kind !== 'textRowHandleLabel'),
  };
}
