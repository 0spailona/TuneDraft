// Экранный рендер тетради «как тетрадь» (этап 4 дорожной карты, КАРТА §3):
// ScrollView, внутри которого Skia-канва шириной с полосу отрисовки и высотой
// не меньше вьюпорта: сама канва вмещает весь документ (plan.heightPx, №28 —
// решение 4: draw-вызовы высоты не меняют), а картинка собирается из скролл-
// окна отрисовки (№28) — примитивы видимых строк плюс запас; над лимитом
// GPU-текстуры канва деградирует (возможная пустая канва) с предупреждением
// в журнал, не падая. Канва дотягивается до низа окна, чтобы короткий документ
// не оставлял неокрашенный «хвост» под бумагой.
//
// Advance единицы геометрии (ADR-0004, №32) измеряется по метрикам моно-шрифта
// цифр лада из темы; целевая ширина движка — floor(widthPx / advance) в
// символах (№23). Поворот экрана меняет widthPx → layout и план строятся
// заново (№23), модель тетради не меняется.
//
// Интерактивность (№11, №40): GestureDetector от react-native-gesture-handler
// поверх канвы — тап через hit-тест плана (hit-test.ts) превращается в цель
// (ячейка/колонка/null, №5, №35) и уходит наверх через onTap; long-press
// отдаёт сырую точку (базис длинных жестов редактирования, №36); drag вдоль
// строки активирует выделение-диапазон (№36, путь 2) — hit-тест точки касания
// и текущей точки доставляется приложению, которое и собирает диапазон.
// ScrollView остаётся: прокрутка не отнята (drag «проваливается» при
// вертикальном смещении), окно примитивов (№28) синхронизируется с
// прокруткой (onScroll → computeDrawWindow → applyDrawWindow).
//
// Слой Infrastructure (rendering): импортирует Domain вниз (R1–R3);
// геометрии в компоненте нет — только перевод ширины экрана в символы движка
// и делегирование плану (plan.ts), hit-тесту (hit-test.ts) и Skia-переводчику
// (skia.ts).
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { PixelRatio, StyleSheet, useWindowDimensions, View } from 'react-native';
import type { LayoutChangeEvent } from 'react-native';
import { Canvas, Picture } from '@shopify/react-native-skia';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import type { GestureType } from 'react-native-gesture-handler';
import Animated, {
  runOnJS,
  useAnimatedScrollHandler,
  useSharedValue,
} from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import type { EntityId, Notebook } from '../../domain/tabulature/types';
import { hitTestPlan, hitTestRowHandle } from './hit-test';
import type { HitTestPoint, HitTestResult } from './hit-test';
import { applyDrawWindow, buildFullDrawPlan, computeDrawWindow } from './plan';
import type { RowHandleZone, SelectionTarget } from './plan';
import {
  buildNotebookPicture,
  createSkiaTextLineMeasurer,
  getNotebookFonts,
  measureMonoAdvancePx,
} from './skia';
import { canvasTextureHeightWarning } from './texture-limit';
import { theme } from './theme';

/**
 * Флаг «о лимите текстуры уже предупрежены» — на процесс (№28): канва остаётся
 * полной высоты, над лимитом предупреждение честное, но журнал не спамится
 * при каждом изменении высоты канвы (пересборка контента, измерение вьюпорта).
 */
let textureLimitWarnedOnce = false;

export interface NotebookCanvasProps {
  /** Модель тетради (владелец данных, №23): фиксируется на весь сеанс. */
  readonly notebook: Notebook;
  /** Ширина полосы отрисовки в px (ширина экрана; поворот меняет её, №23). */
  readonly widthPx: number;
  /**
   * Выделение (№40): подсвечивается планом — рамка ячейки или полоса колонки
   * (№35). Не задано — подсветки нет.
   */
  readonly selection?: SelectionTarget;
  /**
   * Тап по канве (№5, №35): цель из hit-теста плана — ячейка, колонка или
   * null (тап мимо зон). Не задан — тапы не обрабатываются.
   */
  readonly onTap?: (hit: HitTestResult) => void;
  /**
   * Long-press по канве (№36): событие с точкой (px документа), hit-тестом
   * зоны и hit-тестом ручки строки — приложение различает лонг-тап пустого
   * места (ввод текст-строки, №36/№27), лонг-тап ручки (drag в корзину)
   * и зоны (базис жестов строк; ревью ST-5, находка 18а). Выбор действия —
   * забота приложения, не канвы.
   */
  readonly onLongPress?: (event: LongPressEvent) => void;
  /**
   * Начало drag-выделения вдоль строки (№36, путь 2): жест активируется
   * горизонтальным смещением, доставляется hit-тест ТОЧКИ КАСАНИЯ (до
   * порога активации) — якорь выделения. null — drag начался вне зон,
   * выделение не начинается.
   */
  readonly onSelectionDragStart?: (hit: HitTestResult) => void;
  /**
   * Движение drag-выделения (№36, путь 2): hit-тест текущей точки —
   * колонка-голова диапазона или null (палец вне зон — приложение
   * сохраняет диапазон).
   */
  readonly onSelectionDragMove?: (hit: HitTestResult | null) => void;
  /** Завершение drag-выделения (палец отпущен; отмена жеста — тоже конец). */
  readonly onSelectionDragEnd?: () => void;
  /**
   * Drag строк за ручки (№36, этап 6): перенос и drag в корзину. Не задан —
   * жесты drag неактивны и план строится без ручек строк (rowHandles: []):
   * чтение не несёт hit-геометрии drag'а вовсе — ручка не отвечает ни тапом,
   * ни лонг-тапом, ни drag'ом (№40; тесты). Разведение жест/скролл (№36):
   * активация — только с ручки строки, тело строки остаётся прокрутке.
   */
  readonly ribbonDrag?: RibbonDragHandlers;
  /**
   * Слот оверлея drag'а (№36): дети канвы рендерятся внутри скролла поверх
   * картинки, в координатах ДОКУМЕНТА (плавающий превью строки, линия
   * вставки). Ответственность children — pointerEvents="none" и абсолютное
   * позиционирование.
   */
  readonly children?: ReactNode;
  /**
   * Актуальный scrollY документа (№36): тикер автоскролла drag'а считает
   * точку жеста в координатах вьюпорта (px документа − scrollY).
   */
  readonly onScrollYChange?: (yPx: number) => void;
  /**
   * Shared value scrollY (2-й тур ревью этапа 6, находка 2а): канва пишет
   * фактический offset на UI-потоке (useAnimatedScrollHandler) — решения
   * корзины на экране (подсветка, hit-тест drop'а) читают актуальное
   * значение, а не последний JS-отчёт onScroll (тот отстаёт при активном
   * автоскролле). Не задан — экран корзину не считает.
   */
  readonly scrollYShared?: SharedValue<number>;
  /**
   * API прокрутки канвы (№36): канва назначает реализацию, тикер автоскролла
   * drag'а (экран) вызывает scrollTo. Не задан — автоскролл недоступен.
   */
  readonly scrollApiRef?: { current: RibbonScrollApi | null };
}

/** Режим drag'а строки (№36): 'move' — перенос, 'delete' — drag в корзину. */
export type RibbonDragMode = 'move' | 'delete';

/**
 * Событие лонг-тапа канвы (№36): точка в px документа, hit-тест зоны
 * (ячейка/колонка/null) и hit-тест ручки строки (plan.rowHandles).
 */
export interface LongPressEvent {
  readonly point: HitTestPoint;
  readonly hit: HitTestResult;
  readonly handleLineId: EntityId | null;
}

/** Обработчики drag'а строк (№36): точки — в px документа (координаты канвы). */
export interface RibbonDragHandlers {
  /** Drag начался на ручке строки: режим, строка, точка захвата. */
  readonly onStart: (lineId: EntityId, mode: RibbonDragMode, start: HitTestPoint) => void;
  /** Движение активного drag'а: текущая точка пальца. */
  readonly onMove: (point: HitTestPoint) => void;
  /** Палец отпущен: финальная точка; drop/промах/корзина решает приложение. */
  readonly onEnd: (point: HitTestPoint) => void;
  /** Жест отнят системой (конкуренция жестов, отмена касания) — без мутации. */
  readonly onCancel: () => void;
}

/** Управление прокруткой канвы (№36): автоскролл drag'а у краёв вьюпорта. */
export interface RibbonScrollApi {
  scrollTo(yPx: number): void;
}

/** Прямоугольник ручки для worklet-скана (№36): вырезка RowHandleZone. */
interface WorkletHandleRect {
  readonly lineId: EntityId;
  readonly rect: {
    readonly xPx: number;
    readonly yPx: number;
    readonly widthPx: number;
    readonly heightPx: number;
  };
}

/**
 * Скан ручки в worklet'е (№36): та же арифметика «точка в прямоугольнике»,
 * что и в hitTestRowHandle (hit-test.ts). Двойник сознателен: вызов
 * немаркированной 'worklet'-функции из worklet'а невозможен, а маркировка
 * инфраструктурного модуля директивой тянула бы reanimated-плагин в
 * юнит-тесты плана. Совпадение логики пинится тестами hit-test.ts.
 */
function findHandleLineIdWorklet(
  handles: readonly WorkletHandleRect[],
  xPx: number,
  yPx: number,
): EntityId | null {
  'worklet';
  for (const handle of handles) {
    const rect = handle.rect;
    if (
      xPx >= rect.xPx &&
      xPx < rect.xPx + rect.widthPx &&
      yPx >= rect.yPx &&
      yPx < rect.yPx + rect.heightPx
    ) {
      return handle.lineId;
    }
  }
  return null;
}

/** Порог активации drag'а строки (№36): как activeOffset drag-выделения. */
const DRAG_SLOP_PX = 10;

/**
 * Рендер тетради на Skia-канве (№23): детерминированная цепочка
 * модель → layout (движок) → план → Skia-картинка; повторный рендер тех же
 * входов даёт то же изображение (№14). Все изменения ширины проходят через
 * пересборку layout — в компоненте нет собственной арифметики переносов.
 */
export function NotebookCanvas({
  notebook,
  widthPx,
  selection,
  onTap,
  onLongPress,
  onSelectionDragStart,
  onSelectionDragMove,
  onSelectionDragEnd,
  ribbonDrag,
  children,
  onScrollYChange,
  scrollYShared,
  scrollApiRef,
}: NotebookCanvasProps) {
  const { height: windowHeightPx } = useWindowDimensions();
  // Высота вьюпорта скролла (ревью ST-5, находка 12а): высота окна —
  // приближение (тулбар съедает высоту и оставляет лишнюю «бумагу» в конце
  // прокрутки); реальный вьюпорт приходит из onLayout ScrollView.
  const [measuredHeightPx, setMeasuredHeightPx] = useState<number | null>(null);
  const handleScrollLayout = useCallback((event: LayoutChangeEvent) => {
    const height = Math.floor(event.nativeEvent.layout.height);
    if (height > 0) {
      setMeasuredHeightPx(height);
    }
  }, []);
  // Шрифты и advance — общий экземпляр на процесс (тур-3 ревью ST-5, находка
  // 4а): экран мерит ёмкость по тому же шрифту, замер кешируется в skia.ts.
  const fonts = getNotebookFonts();
  const advancePx = measureMonoAdvancePx(fonts.fretDigits);
  const measurer = useMemo(() => createSkiaTextLineMeasurer(fonts.textLine), [fonts]);

  // Полный план (№28): строится один раз на изменение контента (модель, ширина,
  // высота шрифтов, выделение) и режима — ручки строк только в правке (№40) —
  // и несёт геометрию ВСЕГО документа — таблицу границ строк для окна и полную
  // высоту канвы; окно его не режет. Сборка «layout → план» — общая с экраном
  // точка buildFullDrawPlan (4-й тур ревью этапа 6, находка 2): входы двух
  // планов расходиться не могут.
  const fullPlan = useMemo(
    () =>
      buildFullDrawPlan(notebook, {
        theme,
        advancePx,
        widthPx,
        measurer,
        selection,
        // Ручки — hit-геометрия drag'а (№36), а drag приходит только из правки
        // (№40): в чтении план без ручек — hitTestRowHandle и worklet-скан
        // отвечают пустотой, ключ 𝄢 остаётся частью нотации таб-строки.
        rowHandles: ribbonDrag !== undefined,
      }),
    [notebook, widthPx, advancePx, measurer, selection, ribbonDrag],
  );

  // Прокрутка (№28): верх вьюпорта в координатах документа. Локальные
  // координаты канвы совпадают с координатами документа (детектор жестов на
  // канве — см. ниже), поэтому contentOffset ScrollView читается напрямую.
  // Обработчик — worklet на UI-потоке (2-й тур ревью этапа 6, находка 2а):
  // offset пишется в shared value синхронно со скроллом, решения корзины
  // на экране читают актуальное значение без лага JS-отчётов onScroll.
  // JS-сторона (окно примитивов №28, колбэк onScrollYChange тикера) догоняет
  // через runOnJS — контракты прежние.
  const [scrollYPx, setScrollYPx] = useState(0);
  const publishScrollYPx = useCallback(
    (yPx: number) => {
      setScrollYPx(yPx);
      onScrollYChange?.(yPx);
    },
    [onScrollYChange],
  );
  const scrollHandler = useAnimatedScrollHandler(
    {
      onScroll: (event) => {
        // iOS при overscroll-подпрыгивании отдаёт отрицательный offset: зажим в 0.
        const yPx = Math.max(0, event.contentOffset.y);
        if (scrollYShared !== undefined) {
          scrollYShared.value = yPx;
        }
        runOnJS(publishScrollYPx)(yPx);
      },
    },
    [scrollYShared, publishScrollYPx],
  );
  // API прокрутки (№36): реф прокрутки + назначение scrollApiRef эффектом —
  // тело рендера остаётся без side-effect'ов; отписка обнуляет API экрана.
  const scrollRef = useRef<Animated.ScrollView | null>(null);
  useEffect(() => {
    if (scrollApiRef === undefined) {
      return;
    }
    scrollApiRef.current = {
      scrollTo: (yPx: number) => {
        scrollRef.current?.scrollTo({ y: yPx, animated: false });
      },
    };
    return () => {
      scrollApiRef.current = null;
    };
  }, [scrollApiRef]);

  // Скролл-окно (№28): видимые строки ленты плюс запас. Размер запаса —
  // один вьюпорт в обе стороны: быстрый бросок попадает в уже отрисованный
  // запас, а работа окна остаётся ограниченной видимой областью.
  const viewportHeightPx = measuredHeightPx ?? windowHeightPx;
  const drawWindow = useMemo(
    () =>
      computeDrawWindow(fullPlan.rowOffsetsPx, {
        scrollYPx,
        viewportHeightPx,
        marginPx: viewportHeightPx,
      }),
    [fullPlan, scrollYPx, viewportHeightPx],
  );
  // Срез окна (№28): картинка и зоны тапа — только строки окна; геометрия
  // (высота канвы, таблица строк) остаётся полной (решение 4). Срез — чистая
  // фильтрация готового плана: прокрутка не перестраивает layout/план.
  // Мемоизация по ЗНАЧЕНИЯМ окна, не по объекту (ревью этапа 6, находка 1а):
  // drawWindow пересоздаётся на каждый кадр прокрутки, значения же меняются
  // только на пересечении границ строк (запас ±1 вьюпорт) — промежуточные
  // кадры переиспользуют срез по ссылке, и картинка ниже (useMemo от plan)
  // не переписывается на каждый кадр.
  const windowFirstRow = drawWindow.firstRow;
  const windowLastRow = drawWindow.lastRow;
  const plan = useMemo(
    () => applyDrawWindow(fullPlan, { firstRow: windowFirstRow, lastRow: windowLastRow }),
    [fullPlan, windowFirstRow, windowLastRow],
  );

  // Актуальный план для hit-теста жестов (ревью ST-5, находка 8 — тот же
  // приём, что stateRef экрана): выделение меняется на каждый шаг drag-жеста
  // (№36), план пересобирается следом. Жестовые колбэки ниже читают план
  // через ref и потому стабильны — детектор жестов не пересобирается посреди
  // активного drag-выделения (обновление конфигурации активного жеста
  // сбросило бы распознавание). Запись — в layout-эффекте, не в теле рендера.
  const planRef = useRef(plan);
  useLayoutEffect(() => {
    planRef.current = plan;
  }, [plan]);

  // Ручки строк для worklet'а drag'а (№36): shared value вместо замыкания —
  // жест не пересобирается на пересборке плана. Прокрутка меняет срез окна
  // каждый кадр; обновление конфигурации активного жеста сбросило бы
  // распознавание посреди drag'а (тот же урок, что planRef выше — для
  // UI-потока). Синхронизация — в layout-эффекте, отставание на кадр
  // сознательно: активация drag'а читает геометрию прошлого кадра.
  // В чтении таблица пуста: план строится без ручек (№40).
  const handleRects = useMemo(
    () =>
      plan.rowHandles.map((handle: RowHandleZone): WorkletHandleRect => ({
        lineId: handle.lineId,
        rect: handle.rect,
      })),
    [plan],
  );
  const handlesShared = useSharedValue<readonly WorkletHandleRect[]>([]);
  useLayoutEffect(() => {
    handlesShared.value = handleRects;
  }, [handleRects, handlesShared]);
  // Координация пан-жеста drag'а и лонг-тапа (№36): точка захвата, ручка под
  // ней, признак активного drag'а и «лонг-тап на ручке распознан» (режим
  // корзины). Shared values: решение об активации принимает UI-поток без
  // кругового рейса в JS.
  const dragStartShared = useSharedValue<HitTestPoint | null>(null);
  const dragHandleShared = useSharedValue<EntityId | null>(null);
  const dragActiveShared = useSharedValue(false);
  const deleteArmedShared = useSharedValue(false);
  // Идентификатор пальца drag'а (3-й тур ревью этапа 6, находка 3): жест
  // живёт в координатах ПЕРВОГО касания последовательности — второй палец
  // (ладонь на планшете) не переписывает ни точку захвата, ни ручку, а его
  // поднятие не завершает drag. −1 — активной последовательности нет.
  const dragTouchIdShared = useSharedValue(-1);
  // Точка КАСАНИЯ drag-выделения (ревью этапа 6, находка 2а): на Android
  // activate() пан-жеста сбрасывает накопление translationX/Y — в onStart
  // сдвиг всегда 0, и «x − translationX» вернул бы точку активации
  // (касание + slop), а не касания. Якорь — колонка под точкой касания:
  // фиксируем её в onTouchesDown на UI-потоке, отдаём в onStart.
  const selectionStartShared = useSharedValue<HitTestPoint | null>(null);

  const picture = useMemo(() => buildNotebookPicture(plan, fonts), [plan, fonts]);

  // Жесты канвы (№11): hit-тест — чистая JS-функция над планом, из worklet-потока
  // жестов обычный объект недоступен, поэтому точка уезжает в JS через runOnJS,
  // и тап разрешается в цель на JS-потоке над актуальным планом (№5, №35) —
  // через planRef (см. выше): колбэки стабильны между пересборками плана.
  // Long-press отдаёт сырую точку без выбора цели (№36: выбор — забота
  // приложения). ScrollView остаётся распознавать прокрутку.
  const onTapPoint = useMemo(() => {
    if (onTap === undefined) {
      return undefined;
    }
    return (point: HitTestPoint) => onTap(hitTestPlan(planRef.current, point));
  }, [onTap]);
  const tap = useMemo(
    () =>
      Gesture.Tap()
        .maxDuration(250)
        .onStart((event) => {
          'worklet';
          if (onTapPoint !== undefined) {
            runOnJS(onTapPoint)({ xPx: event.x, yPx: event.y });
          }
        }),
    [onTapPoint],
  );
  // Long-press (№36, находка 18а): разрешается на JS-потоке над актуальным
  // планом (planRef) — приложение получает точку + hit-тест зоны + hit-тест
  // ручки строки (№36: «пустое место — текст-строка, ручка — корзина»).
  const onLongPressPoint = useMemo(() => {
    if (onLongPress === undefined) {
      return undefined;
    }
    return (point: HitTestPoint) =>
      onLongPress({
        point,
        hit: hitTestPlan(planRef.current, point),
        handleLineId: hitTestRowHandle(planRef.current, point)?.lineId ?? null,
      });
  }, [onLongPress]);
  const longPress = useMemo(
    () =>
      Gesture.LongPress()
        // 4 ревью ST-5: тап — до 250 мс, лонг-тап — от 300 мс. Дефолтная
        // minDuration (~500 мс) оставляла «мёртвую зону» 250–500 мс:
        // удержание такой длины не срабатывало ни как тап, ни как лонг-тап.
        // 6б ревью ST-5: остаточная зона 250–300 мс сознательная — press
        // короче 300 мс не должен открывать ввод текст-строки (случайный
        // удерж при прокрутке), а стык «в точку» 250 мс сделал бы жест
        // слишком чувствительным.
        .minDuration(300)
        .onStart((event) => {
          'worklet';
          // Ручка под лонг-тапом (№36) ставит drag в режим корзины: первое
          // смещение пальца активирует пан-жест drag'а в 'delete' (см. ниже).
          // Только при собранных жестах drag'а строк (правка, №40): в чтении
          // ribbonDrag не приходит, а сброс флага живёт в touch-колбэках
          // rowDrag — не поставленный в чтении флаг не может «дозреть» к
          // первому drag'у правки (3-й тур ревью этапа 6, находка 1).
          if (
            ribbonDrag !== undefined &&
            findHandleLineIdWorklet(handlesShared.value, event.x, event.y) !== null
          ) {
            deleteArmedShared.value = true;
          }
          if (onLongPressPoint !== undefined) {
            runOnJS(onLongPressPoint)({ xPx: event.x, yPx: event.y });
          }
        }),
    [onLongPressPoint, handlesShared, deleteArmedShared, ribbonDrag],
  );

  // Drag-выделение вдоль строки (№36, путь 2): горизонтальное смещение
  // активирует жест, вертикальное «проваливает» его — вертикаль остаётся
  // прокрутке ScrollView. Якорь выделения — колонка под точкой КАСАНИЯ, не
  // под позицией пальца на активации (шаг порога 10 px сопоставим с шириной
  // узкой колонки-черты). Точку касания даёт selectionStartShared: на
  // Android activate() сбрасывает накопление translationX/Y — полагаться
  // на «x − translationX» в onStart нельзя (см. выше, находка 2а).
  const onDragStartPoint = useMemo(() => {
    if (onSelectionDragStart === undefined) {
      return undefined;
    }
    return (point: HitTestPoint) => onSelectionDragStart(hitTestPlan(planRef.current, point));
  }, [onSelectionDragStart]);
  const onDragMovePoint = useMemo(() => {
    if (onSelectionDragMove === undefined) {
      return undefined;
    }
    return (point: HitTestPoint) => onSelectionDragMove(hitTestPlan(planRef.current, point));
  }, [onSelectionDragMove]);
  const onDragEndPoint = useMemo(() => {
    if (onSelectionDragEnd === undefined) {
      return undefined;
    }
    return () => onSelectionDragEnd();
  }, [onSelectionDragEnd]);
  // Реф drag'а строк (№36): drag-выделение ждёт его ПРОВАЛА, чтобы жесты
  // не съели друг друга на ручке (касание на ручке — только drag строки;
  // касание мимо ручек проваливает drag строк первым — выделение идёт).
  const rowDragRef = useRef<GestureType | undefined>(undefined);
  const selectionDrag = useMemo(() => {
    if (onDragStartPoint === undefined || onDragEndPoint === undefined) {
      return undefined;
    }
    return Gesture.Pan()
      .activeOffsetX([-10, 10])
      .failOffsetY([-10, 10])
      .requireExternalGestureToFail(rowDragRef)
      .onTouchesDown((event) => {
        'worklet';
        // Точка касания — до порога активации и без сдвига translation.
        const touch = event.allTouches[0];
        if (touch !== undefined) {
          selectionStartShared.value = { xPx: touch.x, yPx: touch.y };
        }
      })
      .onStart(() => {
        'worklet';
        const start = selectionStartShared.value;
        if (start !== null) {
          runOnJS(onDragStartPoint)(start);
        }
      })
      .onUpdate((event) => {
        'worklet';
        if (onDragMovePoint !== undefined) {
          runOnJS(onDragMovePoint)({ xPx: event.x, yPx: event.y });
        }
      })
      .onEnd(() => {
        'worklet';
        runOnJS(onDragEndPoint)();
      });
  }, [onDragStartPoint, onDragMovePoint, onDragEndPoint, rowDragRef, selectionStartShared]);

  // Drag строк за ручки (№36, этап 6): перенос ('move') и drag в корзину
  // ('delete'). Ручка (𝄢 таб-строки, полоска текст-строки) + смещение за
  // порог — активация drag'а; лонг-тап на ручке (см. longPress) переключает
  // режим на корзину (deleteArmed). Тело строки drag не активирует
  // (разведение жест/скролл, №36): смещение с тела проваливает жест —
  // прокрутка остаётся ScrollView, drag-выделение (ждущее провала, см.
  // requireExternalGestureToFail) продолжает распознавание. Активация и
  // скан ручки — на UI-потоке (handlesShared, worklet-двойник
  // hitTestRowHandle); доставка событий — через runOnJS, как у тапа.
  // Multi-touch: жест следует за первым пальцем последовательности
  // (dragTouchIdShared), второй — игнорируется (3-й тур ревью этапа 6,
  // находка 3).
  const onDragHandleStart = useMemo(() => ribbonDrag?.onStart, [ribbonDrag]);
  const onDragHandleMove = useMemo(() => ribbonDrag?.onMove, [ribbonDrag]);
  const onDragHandleEnd = useMemo(() => ribbonDrag?.onEnd, [ribbonDrag]);
  const onDragHandleCancel = useMemo(() => ribbonDrag?.onCancel, [ribbonDrag]);
  const rowDrag = useMemo(() => {
    if (
      onDragHandleStart === undefined ||
      onDragHandleMove === undefined ||
      onDragHandleEnd === undefined ||
      onDragHandleCancel === undefined
    ) {
      return undefined;
    }
    return Gesture.Pan()
      .manualActivation(true)
      .withRef(rowDragRef)
      .onTouchesDown((event) => {
        'worklet';
        // Пиннинг пальца (3-й тур ревью этапа 6, находка 3): точку захвата
        // и ручку ставит только ПЕРВОЕ касание последовательности; второй
        // палец не переписывает ни то, ни другое. changedTouches несёт
        // именно новое касание (нативник RNGH).
        if (dragTouchIdShared.value !== -1) {
          return;
        }
        const touch = event.changedTouches[0];
        if (touch === undefined) {
          return;
        }
        dragTouchIdShared.value = touch.id;
        dragStartShared.value = { xPx: touch.x, yPx: touch.y };
        dragHandleShared.value = findHandleLineIdWorklet(handlesShared.value, touch.x, touch.y);
      })
      .onTouchesMove((event, manager) => {
        'worklet';
        // Точка drag'а — пиннутый палец (3-й тур ревью этапа 6, находка 3):
        // move-события приходят и от второго пальца, в allTouches оба
        // равноправны — разрешаем по запинненному id (fallback на первый —
        // прежнее поведение, если пиннутый палец отнят системой).
        const touch =
          event.allTouches.find((candidate) => candidate.id === dragTouchIdShared.value) ??
          event.allTouches[0];
        const start = dragStartShared.value;
        if (touch === undefined || start === null) {
          return;
        }
        if (dragActiveShared.value) {
          runOnJS(onDragHandleMove)({ xPx: touch.x, yPx: touch.y });
          return;
        }
        const moved =
          Math.abs(touch.x - start.xPx) > DRAG_SLOP_PX ||
          Math.abs(touch.y - start.yPx) > DRAG_SLOP_PX;
        const handleLineId = dragHandleShared.value;
        if (handleLineId !== null && moved) {
          // Ручка + смещение — drag строки (№36): режим — перенос, либо
          // корзина, если лонг-тап на ручке уже распознался. Активация
          // забирает касание у прокрутки; при активации deleteArmed снят —
          // режим уже зафиксирован в onStart.
          dragActiveShared.value = true;
          const mode: RibbonDragMode = deleteArmedShared.value ? 'delete' : 'move';
          deleteArmedShared.value = false;
          manager.activate();
          runOnJS(onDragHandleStart)(handleLineId, mode, start);
          return;
        }
        if (handleLineId === null && moved) {
          // Тело строки — не ручка (№36): провал возвращает касание прокрутке.
          manager.fail();
        }
      })
      .onTouchesUp((event) => {
        'worklet';
        // Конец drag'а — только поднятие пиннутого пальца (3-й тур ревью
        // этапа 6, находка 3): наTouchesUp срабатывает по каждому поднятию,
        // changedTouches несёт именно поднятые касания. Поднялся второй
        // палец — drag продолжается, состояние не трогаем.
        const lifted = event.changedTouches.find(
          (candidate) => candidate.id === dragTouchIdShared.value,
        );
        if (lifted === undefined) {
          return;
        }
        if (dragActiveShared.value) {
          runOnJS(onDragHandleEnd)({ xPx: lifted.x, yPx: lifted.y });
        }
        dragStartShared.value = null;
        dragHandleShared.value = null;
        dragActiveShared.value = false;
        deleteArmedShared.value = false;
        dragTouchIdShared.value = -1;
      })
      .onTouchesCancelled(() => {
        'worklet';
        if (dragActiveShared.value) {
          runOnJS(onDragHandleCancel)();
        }
        dragStartShared.value = null;
        dragHandleShared.value = null;
        dragActiveShared.value = false;
        deleteArmedShared.value = false;
        dragTouchIdShared.value = -1;
      });
  }, [
    onDragHandleStart,
    onDragHandleMove,
    onDragHandleEnd,
    onDragHandleCancel,
    rowDragRef,
    handlesShared,
    dragStartShared,
    dragHandleShared,
    dragActiveShared,
    deleteArmedShared,
    dragTouchIdShared,
  ]);
  // Simultaneous, а не Exclusive: условия жестов не пересекаются (тап — до
  // 250 мс без смещения, лонг-тап — от 300 мс на месте, drag — от 10 px по
  // горизонтали), и drag обязан выживать после «медленного» старта, когда
  // лонг-тап уже распознался: Exclusive отменил бы его при начале
  // смещения, и выделение вдоль строки не росло бы.
  // Drag строк (№36) в той же компании: активация только с ручки (worklet),
  // тело строки — провал; drag-выделение ждёт его провала, поэтому на ручке
  // касание достаётся только drag'у строки.
  const gestures = useMemo(() => {
    const all = selectionDrag === undefined ? [tap, longPress] : [tap, longPress, selectionDrag];
    const composed = rowDrag === undefined ? all : [...all, rowDrag];
    return Gesture.Simultaneous(...composed);
  }, [tap, longPress, selectionDrag, rowDrag]);

  // Канва не ниже вьюпорта: канва вмещает весь документ (полная высота полного
  // плана — решение 4: окно №28 режет примитивы, не геометрию), но при
  // коротком документе остаток экрана ниже документа остаётся за пределами
  // канвы — красим его бумагой, растягивая канву до вьюпорта скролла
  // (измеренного onLayout; до первого кадра — высота окна; фон канвы —
  // colors.background, см. skia.ts drawColor).
  const canvasHeight = Math.max(fullPlan.heightPx, measuredHeightPx ?? windowHeightPx);

  // Guard лимита GPU-текстуры (ревью ST-5, находка 5): канва выше лимита
  // железа рисуется пустой при живой прокрутке — отказ незаметен. log — из
  // эффекта, а не из тела рендера: side-effect в рендере срабатывал бы на
  // каждом кадре и заспамил бы журнал. Окно примитивов (№28) картинку
  // ограничивает, но канва остаётся полной высоты (решение 4) — от blank-out
  // над лимитом окно не спасает (сознательное отклонение: снятие лимита —
  // отдельная задача после MVP), поэтому предупреждение остаётся и логируется
  // один раз на процесс.
  // Сравнение — в физических пикселях (2-й тур ревью ST-5, находка 2а):
  // canvasHeight и весь план — логические px (dp), а GL_MAX_TEXTURE_SIZE —
  // физические; плотность применяется здесь, в месте вызова, — сама функция
  // guard'а остаётся чистой, без платформы (проверяется юнит-тестом).
  useEffect(() => {
    const warning = canvasTextureHeightWarning(canvasHeight * PixelRatio.get());
    if (warning !== null && !textureLimitWarnedOnce) {
      console.warn(warning);
      textureLimitWarnedOnce = true;
    }
  }, [canvasHeight]);

  // Детектор крепится к канве, а не к ScrollView (ревью ST-5, находка 1а):
  // координаты жеста (event.x/y) локальны для view, к которой прикреплён
  // обработчик. Канва вмещает весь документ (plan.heightPx), поэтому её
  // локальные координаты совпадают с координатами документа — компенсация
  // прокрутки не нужна. Детектор на ScrollView отдавал бы вьюпорт-относительные
  // координаты: после скролла тап выбирал бы чужую ячейку. Зоны тапа — срез
  // окна (№28): тап в строку за окном — null, строка не отрисована.
  return (
    <Animated.ScrollView
      ref={scrollRef}
      style={styles.scroll}
      onLayout={handleScrollLayout}
      onScroll={scrollHandler}
      scrollEventThrottle={16}
    >
      <View style={{ width: widthPx, height: canvasHeight }}>
        <GestureDetector gesture={gestures}>
          <Canvas style={{ width: widthPx, height: canvasHeight }}>
            <Picture picture={picture} />
          </Canvas>
        </GestureDetector>
        {/* Оверлей drag'а (№36): слой документа поверх картинки — children
            позиционируются абсолютно и обязаны пропускать касания
            (pointerEvents="none"): жесты живут на канве. */}
        {children}
      </View>
    </Animated.ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: {
    flex: 1,
  },
});
