// Экран редактора (этап 5 дорожной карты, КАРТА §3) — Entry-уровень (R4):
// клей «жесты/панели → интенты → контроллер (src/application/editing) →
// NotebookCanvas (src/infrastructure/rendering)». Собственной бизнес-логики
// нет: applyIntent исполняется на уровне события (3а ревью ST-5 — редьюсер
// без эффектов и генерации id), эффект кармана (№26) исполняет стабильный
// no-op writer (реальный карман — этап 7). Тапы канвы
// разрешаются hit-тестом плана (№5, №35), отказ модели → предупреждение из
// словаря (№31). Все видимые строки — из словаря (№31).

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useReducer,
  useRef,
  useState,
} from 'react';
import { StatusBar, StyleSheet, Text, Pressable, View } from 'react-native';
import type { LayoutChangeEvent } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';

import { applyIntent, initialEditorState } from '../../src/application/editing/controller';
import {
  addLineToSelection,
  resolveLineMenuDeletion,
  ribbonLineKind,
  textLineTextById,
} from '../../src/application/editing/line-selection';
import type {
  EditorIntent,
  EditorState,
  PocketWriter,
  Selection,
} from '../../src/application/editing/types';
import {
  RIBBON_AUTOSCROLL_TICK_MS,
  resolveDeletionIntent,
  resolveMoveContainerTarget,
  resolveRibbonInsertPosition,
  ribbonAutoscrollSpeedPxPerTick,
} from '../../src/application/editing/ribbon-gestures';
import type { RibbonGeometry } from '../../src/application/editing/ribbon-gestures';
import { canRedo, canUndo } from '../../src/application/editing/history';
import { systemCapacity } from '../../src/domain/layout-engine';
import {
  resolveTextLineResizeShare,
  resizeTextLine,
  textLineNeighborLength,
} from '../../src/domain/tabulature/model';
import type { IdGenerator } from '../../src/domain/tabulature/ids';
import type {
  EntityId,
  ModelErrorCode,
  Notebook,
  TabLine,
} from '../../src/domain/tabulature/types';
import { NotebookCanvas } from '../../src/infrastructure/rendering/NotebookCanvas';
import type { HitTestPoint, HitTestResult } from '../../src/infrastructure/rendering/hit-test';
import type {
  LongPressEvent,
  ResizeEdgeDragHandlers,
  RibbonDragHandlers,
  RibbonScrollApi,
} from '../../src/infrastructure/rendering/NotebookCanvas';
import type {
  NotebookDrawPlan,
  RowBandFramePrimitive,
  RowFrameZone,
  RowResizeEdgeZone,
  SelectionTarget,
} from '../../src/infrastructure/rendering/plan';
import {
  buildFullDrawPlan,
  dragPreviewSliceOfPlan,
  layoutTargetWidthChars,
} from '../../src/infrastructure/rendering/plan';
import {
  buildNotebookPicture,
  createSkiaTextLineMeasurer,
  getNotebookFonts,
  measureMonoAdvancePx,
} from '../../src/infrastructure/rendering/skia';
import { theme as canvasTheme } from '../../src/infrastructure/rendering/theme';
import { t } from '../../src/i18n';
import type { TranslationKey } from '../../src/i18n';
import { ColumnMenu } from './ColumnMenu';
import { resolveColumnMenuMode } from './column-menu-gates';
import { FretPanel } from './FretPanel';
import { LineMenu } from './LineMenu';
import type { LineMenuItem } from './LineMenu';
import { rowDropped, rowGrabbed } from './haptics';
import { RibbonDragOverlay } from './RibbonDragOverlay';
import { RowTypePicker } from './RowTypePicker';
import { TextEntryModal } from './TextEntryModal';
import type { TextEntryKind } from './TextEntryModal';
import { uiTheme } from './theme';

// ─── Карман автосохранения (№26): интерфейс объявлен приложением (этап 5) ───

/** Заглушка кармана: запись никуда не идёт, реальный карман — этап 7 (№26). */
const pocketWriter: PocketWriter = {
  write: () => undefined,
};

/**
 * Код отказа модели → ключ словаря (№31): Entry мапит код в своё сообщение,
 * не зная, какая операция отказала (контракт EditorWarning).
 */
const WARNING_KEYS: Readonly<Record<ModelErrorCode, TranslationKey>> = {
  'fret-out-of-range': 'warning.fret-out-of-range',
  'string-index-out-of-range': 'warning.string-index-out-of-range',
  'line-not-found': 'warning.line-not-found',
  'column-not-found': 'warning.column-not-found',
  'note-not-found': 'warning.note-not-found',
  'text-not-found': 'warning.text-not-found',
  'cell-not-empty': 'warning.cell-not-empty',
  'column-is-barline': 'warning.column-is-barline',
  'barline-already-set': 'warning.barline-already-set',
  'barline-not-set': 'warning.barline-not-set',
  'barline-column-not-empty': 'warning.barline-column-not-empty',
  'column-text-limit': 'warning.column-text-limit',
  'column-text-too-long': 'warning.column-text-too-long',
  'empty-text': 'warning.empty-text',
  'position-out-of-range': 'warning.position-out-of-range',
  'line-id-duplicate': 'warning.line-id-duplicate',
  'invalid-notebook': 'warning.invalid-notebook',
  'line-not-text': 'warning.line-not-text',
  'band-full': 'warning.band-full',
  'too-short-to-split': 'warning.too-short-to-split',
  'lines-not-mergeable': 'warning.lines-not-mergeable',
  'merge-not-adjacent': 'warning.merge-not-adjacent',
  'merge-not-aligned': 'warning.merge-not-aligned',
  'merge-length-mismatch': 'warning.merge-length-mismatch',
  'invalid-length': 'warning.invalid-length',
  // Т6/З3 (ТЗ-7 §Т6): отказ «Заменить» с несовместимым буфером — меню держит
  // кнопку скрытой (тип-гейтинг), до контроллера доходит только при гонке
  // стейтов. Код уже в домене (ModelErrorCode), маппинг обязателен для
  // полноты этой таблицы.
  'clipboard-type-mismatch': 'warning.clipboard-type-mismatch',
};

/** Действие UI-слоя: посчитанный контроллером стейт или локальное изменение экрана. */
type ScreenAction =
  | { readonly type: 'mutation'; readonly state: EditorState }
  | { readonly type: 'select'; readonly selection: Selection | null }
  | { readonly type: 'set-mode'; readonly mode: EditorState['mode'] };

/**
 * Редьюсер экрана — чистый setter (3а ревью ST-5): applyIntent исполняется
 * на уровне события (dispatchIntent), здесь только сохранение результата.
 * Повторные прогоны редьюсера (StrictMode, конкурентные re-base) не исполняют
 * побочных эффектов и не потребляют генератор id.
 */
function screenReducer(state: EditorState, action: ScreenAction): EditorState {
  switch (action.type) {
    case 'mutation':
      return action.state;
    case 'select':
      return { ...state, selection: action.selection };
    case 'set-mode':
      // Смена режима чистит выделение и последнее предупреждение (№40, №31):
      // отказ предыдущего правочного действия не должен висеть над «Чтением»
      // до следующего успешного интента.
      return { ...state, mode: action.mode, selection: null, warning: null };
  }
}

/** Какие данные редактирует нижняя панель/модалка прямо сейчас. */
interface PanelState {
  /** Панель: 'cell' — панель ладов, 'column' — меню колонки. */
  readonly kind: 'cell' | 'column';
  /** lineId цели (для поиска актуального состояния в тетради). */
  readonly lineId: string;
  readonly columnId: string;
  /** Для панели ячейки: индекс струны. */
  readonly stringIndex: number;
}

/** Модалка ввода текста: что вводится и для какой цели. */
interface TextDraft {
  readonly kind: TextEntryKind;
  /** Для текста колонки: цель. Для текст-строки — не задано. */
  readonly lineId?: string;
  readonly columnId?: string;
  readonly initialValue: string;
  /**
   * Позиция вставки текст-строки (№36, решение 2): «+» — конец ленты,
   * лонг-тап пустого места — место нажатия (resolveRibbonInsertPosition).
   * Для текста колонки не задано (вставка в меню колонки, №35).
   */
  readonly position?: number;
}

// ─── Минимальная цель нажатия (№37, №40): вертикальный hitSlop ──────────────

/**
 * Видимая высота кнопок тулбара (№37) и переключателя Править/Чтение (№40)
 * ≈ 28–30px (текст 13 + paddingVertical 6×2) — ниже минимальной цели
 * нажатия 48dp. Зона тапа расширяется хитом на 10px вверх/вниз: layout,
 * вёрстка и взаимное расположение не меняются. Вертикальный slop не
 * конфликтует с соседями — тулбар в один ряд, сверху паддинг тулбара,
 * снизу некликабельная строка предупреждения.
 */
const TOUCH_TARGET_HIT_SLOP = { top: 10, bottom: 10 };

/** Захваченный контейнер drag'а: что нужно обработчикам и оверлею (Т2, №36). */
interface RibbonDragState {
  /** Строка ленты — владелец контейнера (таб-строка или член полосы). */
  readonly lineId: EntityId;
  /** Индекс строки-ряда в ленте (срез превью — dragPreviewSliceOfPlan). */
  readonly rowIndex: number;
  /**
   * Порядковый номер рамки контейнера в своей строке (система таб-строки
   * или член полосы): перерасчёт геометрии после мутации вторым пальцем
   * находит ту же рамку в новом плане (мутации драга в Т2 нет, но undo/
   * меню вторым пальцем перестраивают план посреди жеста).
   */
  readonly zoneOrdinal: number;
  /** Прямоугольник рамки-контейнера (зона плана; отсечение превью). */
  readonly zoneRect: RowFrameZone['rect'];
  /** Смещение пальца от ЛЕВОГО края рамки в точке захвата (follow-x). */
  readonly grabOffsetX: number;
  /** Смещение пальца от ВЕРХА рамки в точке захвата (follow-y). */
  readonly grabOffsetY: number;
  /** Текст-строка (член полосы) — контейнер текста, не таб-система. */
  readonly isTextRow: boolean;
}

/**
 * Строка-ряд зоны захвата (Т2): у таб-строки zone.lineId — id строки, у
 * члена полосы — id члена (rowLineIds несёт id полосы). Оба случая — поиск
 * по таблицам плана; −1 — строка не найдена (undo убил её посреди жеста).
 */
function rowIndexForFrameZone(plan: NotebookDrawPlan, lineId: EntityId): number {
  const direct = plan.rowLineIds.indexOf(lineId);
  if (direct !== -1) {
    return direct;
  }
  return plan.rowMemberIds.findIndex((members) => members.includes(lineId));
}

/**
 * Зоны захвата строки-ряда в порядке ленты (Т2, №14): у таб-строки — по
 * одной на систему (одинаковый lineId), у полосы — по одной на члена
 * (свой lineId). Порядок списка — порядок построения ленты.
 */
function frameZonesOfRow(plan: NotebookDrawPlan, rowIndex: number): readonly RowFrameZone[] {
  const rowId = plan.rowLineIds[rowIndex];
  if (rowId === undefined) {
    return [];
  }
  const memberIds = plan.rowMemberIds[rowIndex] ?? [];
  if (memberIds.length > 0) {
    return memberIds
      .map((memberId) => plan.rowFrameZones.find((zone) => zone.lineId === memberId))
      .filter((zone): zone is RowFrameZone => zone !== null);
  }
  return plan.rowFrameZones.filter((zone) => zone.lineId === rowId);
}

/**
 * Порядковый номер зоны в своей строке (Т2): совпадение по lineId и вертикали
 * рамки — зона приходит из ПЛАНА КАНАВЫ (тождественного жестового двойника
 * экрана по построению, №14, но другого объекта): идентичность сравнивает
 * значения. −1 — зона не найдена (жест и план разошлись — не должно быть).
 */
function frameZoneOrdinal(plan: NotebookDrawPlan, rowIndex: number, zone: RowFrameZone): number {
  return frameZonesOfRow(plan, rowIndex).findIndex(
    (candidate) => candidate.lineId === zone.lineId && candidate.rect.yPx === zone.rect.yPx,
  );
}

/**
 * Одинаковое содержимое двух списков id (порядок значим): шаг drag-выделения
 * (№36) сравнивает прежний диапазон с пересчитанным — каждое движение пальца
 * не должно перерисовывать экран, обновление только при смене головы.
 */
function sameIdList(a: readonly EntityId[], b: readonly EntityId[]): boolean {
  return a.length === b.length && a.every((id, index) => id === b[index]);
}

/** Вырезка таблиц границ строк из полного плана — решения жестов (№28). */
function ribbonGeometryOf(plan: NotebookDrawPlan): RibbonGeometry {
  return {
    rowOffsetsPx: plan.rowOffsetsPx,
    rowLineIds: plan.rowLineIds,
    rowMemberIds: plan.rowMemberIds,
  };
}

export interface EditorScreenProps {
  /**
   * Модель тетради (демо-фикстура этапа 4; владелец — App). Контракт ремонта
   * (2-й тур ревью ST-5, находка 9): читается один раз — инициализатором
   * useReducer при монтировании; смена пропа после монтирования экраном
   * не отслеживается. Открытие другой тетради — новый экземпляр экрана
   * с key={notebook.id} (правило ремонта; Library → Editor — этап 7).
   */
  readonly notebook: Notebook;
  /** Начальный режим (№40): новая тетрадь — правка, открытая — чтение. */
  readonly initialMode: EditorState['mode'];
  /** Ширина канвы (поворот меняет её, №23) — прокидывается в канву. */
  readonly widthPx: number;
  /**
   * Генератор id мутаций (R6; 21.1 ревью ST-5): один на тетрадь, создаёт
   * App — общий с фикстурой, чтобы нумерация продолжалась после неё
   * (свой счётчик экрана с нуля коллидил с id фикстуры: tx-2 был «занят»).
   */
  readonly idGen: IdGenerator;
}

/**
 * Экран редактора (№40): тулбар №37 + переключатель Править/Чтение + канва +
 * нижние панели (№21, №35, №36). Тап по канве: hit-тест плана → выделение и
 * панель (только в правке, №40); лонг-тап мимо полос → текст-строка через
 * модалку (№27, №36) в конец ленты (позиционная вставка — этап 6).
 */
export function EditorScreen({ notebook, initialMode, widthPx, idGen }: EditorScreenProps) {
  const [state, dispatch] = useReducer(screenReducer, notebook, (nb) =>
    initialEditorState(nb, initialMode),
  );
  // Актуальное состояние для обработчиков событий (3а): интент применяется
  // к нему вне редьюсера. Ref синхронизируется в layout-эффекте (2-й тур
  // ревью ST-5, находка 8), а не в теле рендера: запись во внешнее
  // состояние во время рендера небезопасна при конкурентных re-base
  // (React 18), а события до коммита видят последний засоммиченный стейт.
  const stateRef = useRef(state);
  useLayoutEffect(() => {
    stateRef.current = state;
  }, [state]);
  const [panel, setPanel] = useState<PanelState | null>(null);
  const [pickerVisible, setPickerVisible] = useState(false);
  const [textDraft, setTextDraft] = useState<TextDraft | null>(null);
  /**
   * Правка существующего текста (№27; 6а и 2b ревью ST-5; Т2а S8): цель и
   * начальное значение — то, что выбрано в меню. Два вида цели: колонка —
   * id текста (edit-column-text сохраняет id текста; один текст — он и
   * выбран, 2–3 — выбор в списке меню колонки), текст-строка — id члена
   * полосы (edit-text-line сохраняет id строки, «Редактировать текст»
   * меню строки).
   */
  const [textEdit, setTextEdit] = useState<
    | {
        readonly kind: 'column';
        readonly lineId: string;
        readonly textId: string;
        readonly initialValue: string;
      }
    | {
        readonly kind: 'line';
        readonly lineId: string;
        readonly initialValue: string;
      }
    | null
  >(null);
  // Ref-зеркала модалки текста (2-й тур ревью этапа 6, находка 3а) — приём
  // stateRef выше: обработчики жестов читают актуальный факт «модалка
  // открыта» вне коммита React, deps колбэков не разъезжаются.
  const textDraftRef = useRef(textDraft);
  const textEditRef = useRef(textEdit);
  useLayoutEffect(() => {
    textDraftRef.current = textDraft;
    textEditRef.current = textEdit;
  }, [textDraft, textEdit]);
  /**
   * Открытое меню строки-контейнера (Т2а, этап 7, шаг S1): снимок рамки
   * (rowBandFrame) на момент лонг-тапа — якорь карточки. Пункты — no-op
   * (S1), модель во время показа меню не меняется; закрытие — тап вне
   * карточки, нажатие пункта, смена режима.
   */
  const [lineMenuFrame, setLineMenuFrame] = useState<RowBandFramePrimitive | null>(null);
  /**
   * Якорь drag-выделения (№36, путь 2): колонка точки КАСАНИЯ жеста — от неё
   * диапазон расширяется «как в тексте» в обе стороны. Это жестовое состояние
   * UI (ref): в состояние контроллера и модель не попадает, санитизация
   * диапазона работает по columnIds.
   */
  const rangeAnchorRef = useRef<EntityId | null>(null);

  // Advance единицы геометрии (№32, ADR-0004): тот же шрифт, что и в канве —
  // ёмкость новой таб-строки считается в тех же символах движка (№20).
  // Шрифты — общий экземпляр на процесс (тур-3 ревью ST-5, находка 4а):
  // один замер advance на оба потребителя, расхождение исключено.
  const fonts = getNotebookFonts();
  const advancePx = measureMonoAdvancePx(fonts.fretDigits);
  // Advance шрифта меток строя (№2): тот же вход, что у канвы, — левый
  // резерв полосы (tuningLabelMarginPx) в планах совпадает by construction.
  const tuningLabelAdvancePx = measureMonoAdvancePx(fonts.tuningLabels);
  const measurer = useMemo(() => createSkiaTextLineMeasurer(fonts.textLine), [fonts]);

  // План жестов ленты (№36): детерминированный двойник плана канвы (№14 —
  // те же входы дают идентичный план): таблицы границ строк (№28) для
  // решений drop'а и позиции вставки, ручки — и картинка превью захваченной
  // строки. Сборка «layout → план» — та же общая точка buildFullDrawPlan,
  // что у канвы (4-й тур ревью этапа 6, находка 2): входы совпадают
  // by construction, своей арифметики у экрана нет. Канва передаёт selection
  // (подсветка примитивов) и rowHandles по режиму — экран ни того, ни другого;
  // двойной проход layout+план на мутацию — принятая цена (№14).
  const gesturePlan = useMemo(
    () =>
      buildFullDrawPlan(state.notebook, {
        theme: canvasTheme,
        advancePx,
        tuningLabelAdvancePx,
        widthPx,
        measurer,
      }),
    [state.notebook, widthPx, advancePx, tuningLabelAdvancePx, measurer],
  );
  // Зеркало плана (приём stateRef выше): обработчики drag'а читают его из
  // ref, поэтому мутация вторым пальцем посреди жеста (undo, меню колонки)
  // не меняет их identity — канва не пересобирает конфигурацию активного
  // жеста, распознавание не сбрасывается (ревью этапа 6, находка 2б;
  // инвариант канвы: planRef/handlesShared — тот же урок).
  const gesturePlanRef = useRef(gesturePlan);
  useLayoutEffect(() => {
    gesturePlanRef.current = gesturePlan;
  }, [gesturePlan]);

  const isEdit = state.mode === 'edit';

  /**
   * Интент → контроллер (3а ревью ST-5): applyIntent исполняется на
   * актуальном состоянии на уровне события, эффекты конвейера (карман, №26)
   * исполняются здесь же — редьюсер остаётся чистым setter'ом. Возвращает,
   * применилась ли мутация: та же ссылка тетради — тихая отмена/отказ
   * (контракт no-op конвейера); хаптике drop'а нужен факт применения.
   */
  const dispatchIntent = useCallback(
    (intent: EditorIntent): boolean => {
      const before = stateRef.current;
      const outcome = applyIntent(before, intent, idGen);
      for (const effect of outcome.effects) {
        if (effect.kind === 'write-pocket') {
          pocketWriter.write(effect.notebook);
        }
      }
      dispatch({ type: 'mutation', state: outcome.state });
      return outcome.state.notebook !== before.notebook;
    },
    [idGen],
  );

  // ─── Захват контейнера лонг-тапом (ТЗ этапа 7 Т2, №36) ────────────────

  /**
   * Автоскролл drag'а: включён с семантикой drop (Т2б — §3 ТЗ: «вернётся
   * с семантикой drop — Т2б»). Тикер, зоны края и скорость — код этапа 6
   * с чистыми тестами; флаг гейтит только СТАРТ тикера.
   */
  const RIBBON_AUTOSCROLL_ACTIVE = true;

  // Ёмкость ленты в символах (Т2б): транспортный вход интента move-container —
  // та же арифметика цели расклада, что строит план (layoutTargetWidthChars,
  // №20/№23): системы, которые резолвит splitTabLineAtSystem, совпадают с
  // нарисованными.
  const targetWidthChars = useMemo(
    () => layoutTargetWidthChars(widthPx, advancePx, canvasTheme),
    [widthPx, advancePx],
  );

  const [drag, setDrag] = useState<RibbonDragState | null>(null);
  // Актуальное состояние drag'а для тикера автоскролла и drop'а (приём
  // stateRef): тикер и событие пальца не зависят от коммита React.
  const dragRef = useRef<RibbonDragState | null>(null);
  // Точка жеста в координатах ВЬЮПОРТА (ревью этапа 6, находка 1б): у
  // неподвижного пальца она инвариантна, что бы ни делал скролл, — тикер
  // читает её напрямую и собирает координату документа как «вьюпорт +
  // актуальный offset скролла» на каждом тике. Прежняя схема хранила
  // документ-координату и компенсировала её целью прошлого тика
  // (pendingScrollTargetRef): при полностью исполненном скролле компенсация
  // нулевая, точка уплывала из зоны края за 2–4 тика — автоскролл глох.
  const pointerViewportYRef = useRef(0);
  // scrollY — shared value канвы: фактический offset UI-потока (2-й тур
  // ревью этапа 6, находка 2а), без лага JS-отчёта onScroll — его читает
  // и тикер автоскролла (включён с Т2б, ADR-0009 §2).
  const scrollYShared = useSharedValue(0);
  const [canvasViewportHeightPx, setCanvasViewportHeightPx] = useState<number | null>(null);
  // Зеркало высоты вьюпорта (приём stateRef): тело тика читает ref — тик
  // не зависит от коммита React и не stale после поворота посреди drag'а.
  const canvasViewportHeightPxRef = useRef<number | null>(null);
  const scrollApiRef = useRef<RibbonScrollApi | null>(null);
  const tickerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  // Позиции превью захвата (Т2): shared values reanimated — движение пальца
  // не пере-рендерит React (№11); пишет экран (onMove из канвы), читают
  // анимированные стили оверлея. Линия вставки (insertLine*) — стык-цель
  // drop'а (Т2б): видимость ведёт резолвер на каждом движении.
  const previewX = useSharedValue(0);
  const previewY = useSharedValue(0);
  const insertLineY = useSharedValue(0);
  const insertLineVisible = useSharedValue(false);

  const handleCanvasAreaLayout = useCallback((event: LayoutChangeEvent) => {
    const height = Math.floor(event.nativeEvent.layout.height);
    if (height > 0) {
      canvasViewportHeightPxRef.current = height;
      setCanvasViewportHeightPx(height);
    }
  }, []);

  /** Останов автоскролла и разбор состояния drag'а — без мутации (Т2/№36). */
  const stopRibbonDrag = useCallback(() => {
    if (tickerRef.current !== null) {
      clearInterval(tickerRef.current);
      tickerRef.current = null;
    }
    dragRef.current = null;
    setDrag(null);
    insertLineVisible.value = false;
  }, [insertLineVisible]);

  const startAutoscrollTicker = useCallback(() => {
    // Т2б: автоскролл включён (ADR-0009 §2) — флаг выше оставлен страховкой
    // быстрого отключения: при false старт тикера не выполняется.
    if (!RIBBON_AUTOSCROLL_ACTIVE) {
      return;
    }
    if (tickerRef.current !== null || canvasViewportHeightPxRef.current === null) {
      return;
    }
    tickerRef.current = setInterval(() => {
      const current = dragRef.current;
      const viewportHeightPx = canvasViewportHeightPxRef.current;
      if (current === null || viewportHeightPx === null) {
        return;
      }
      // Точка жеста — координата вьюпорта (ревью этапа 6, находка 1б): у
      // неподвижного пальца она не меняется. Координата документа собирается
      // на тике: актуальный offset скролла (UI-поток) до scrollTo, целевой —
      // после него (scrollTo — мгновенный прыжок, animated: false).
      const actualScrollY = scrollYShared.value;
      const viewportYPx = pointerViewportYRef.current;
      const speed = ribbonAutoscrollSpeedPxPerTick(viewportYPx, viewportHeightPx);
      if (speed !== 0) {
        // Кламп цели по максимуму документа (5-й тур ревью этапа 6, находка
        // 2а): у конца ленты фактический offset застывает на maxY, и
        // неклампнутая цель на каждом тике уводит превью ниже пальца до
        // первого его движения. Для короткого документа maxY = 0 — тот же
        // кламп, что делает сам ScrollView.
        const maxY = Math.max(0, gesturePlanRef.current.heightPx - viewportHeightPx);
        const targetYPx = Math.min(Math.max(0, actualScrollY + speed), maxY);
        scrollApiRef.current?.scrollTo(targetYPx);
        // Превью приклеено к пальцу (та же находка 1б): при неподвижном
        // пальце события движения не приходят — позиция пересчитывается из
        // точки жеста самой (follow-x пересчитает onMove при следующем
        // движении; тикер в Т2 правит только вертикаль).
        const pointerDocYPx = viewportYPx + targetYPx;
        previewY.value = pointerDocYPx - current.grabOffsetY;
      }
    }, RIBBON_AUTOSCROLL_TICK_MS);
  }, [previewY, scrollYShared]);

  const handleRibbonDragStart = useCallback(
    (zone: RowFrameZone, start: HitTestPoint) => {
      // План и модель — из зеркал (2б): identity колбэка не зависит от
      // мутаций, канва не пересобирает активный жест посреди drag'а.
      const plan = gesturePlanRef.current;
      const rowIndex = rowIndexForFrameZone(plan, zone.lineId);
      const zoneOrdinal = frameZoneOrdinal(plan, rowIndex, zone);
      // Зона обязана принадлежать своей строке ряда: у таб-строки lineId —
      // id строки, у члена полосы — id из rowMemberIds (план — единственный
      // источник геометрии и принадлежности, №14; валидация модели не нужна).
      const rowId = plan.rowLineIds[rowIndex];
      const memberIds = plan.rowMemberIds[rowIndex] ?? [];
      if (
        rowIndex === -1 ||
        zoneOrdinal === -1 ||
        rowId === undefined ||
        (zone.lineId !== rowId && !memberIds.includes(zone.lineId))
      ) {
        return;
      }
      const zoneRect = zone.rect;
      const next: RibbonDragState = {
        lineId: zone.lineId,
        rowIndex,
        zoneOrdinal,
        zoneRect,
        grabOffsetX: start.xPx - zoneRect.xPx,
        grabOffsetY: start.yPx - zoneRect.yPx,
        isTextRow: memberIds.length > 0,
      };
      dragRef.current = next;
      setDrag(next);
      // Точка жеста — вьюпорт (находка 1б); scrollYShared — актуальный offset
      // без лага JS-отчёта. Превью стоит на месте рамки до первого движения.
      // Вибрация захвата — в момент АКТИВАЦИИ драга (ревизия 4 плана Т2 —
      // гибрид: лонг-тап только армит и открывает меню строки, захватом
      // считается первое движение за порог; ADR-0008, поправка 2026-12-25).
      // Меню, успевшее открыться на лонг-тапе, прячется: движение — драг.
      rowGrabbed();
      setLineMenuFrame(null);
      pointerViewportYRef.current = start.yPx - scrollYShared.value;
      previewY.value = zoneRect.yPx;
      previewX.value = zoneRect.xPx;
      // Автоскролл: тикер стартует на активацию драга (включён с Т2б,
      // ADR-0009 §2).
      startAutoscrollTicker();
    },
    [scrollYShared, previewY, previewX, startAutoscrollTicker],
  );

  const handleRibbonDragMove = useCallback(
    (point: HitTestPoint) => {
      const current = dragRef.current;
      if (current === null) {
        return;
      }
      // Точка жеста — вьюпорт (находка 1б): у неподвижного пальца
      // инвариантна; тикер автоскролла читает её без пересчётов.
      pointerViewportYRef.current = point.yPx - scrollYShared.value;
      // Превью следует за пальцем по X и Y (Т2, ревизия 2): y — от верха
      // рамки, x — от левого края рамки с клампом в пределах документа
      // (§5.6 плана Т2).
      previewY.value = point.yPx - current.grabOffsetY;
      previewX.value = Math.min(
        Math.max(0, point.xPx - current.grabOffsetX),
        Math.max(0, widthPx - current.zoneRect.widthPx),
      );
      // Линия вставки — стык-цель drop'а (Т2б): чистый резолвер по таблицам
      // рядов плана (№14, план не мутируется), результат — shared values
      // оверлея (№11: JS-работа на движение — арифметика по таблицам, без
      // ре-рендеров React). Промах и «drop на себя» — линия скрыта.
      const decision = resolveMoveContainerTarget(
        ribbonGeometryOf(gesturePlanRef.current),
        {
          lineId: current.lineId,
          systemOrdinal: current.isTextRow ? null : current.zoneOrdinal,
        },
        point.yPx,
      );
      insertLineVisible.value = decision !== null && !decision.isNoOp;
      insertLineY.value = decision === null ? 0 : decision.boundaryYPx;
    },
    [previewY, previewX, scrollYShared, insertLineVisible, insertLineY, widthPx],
  );

  const handleRibbonDragEnd = useCallback(() => {
    // Drop контейнера (Т2б, вариант А): один жест = ровно один интент
    // move-container или ничего. Решение — тот же чистый резолвер, что
    // вёл линию вставки (№36: решения в ribbon-gestures, не в клее);
    // промах мимо ленты и «drop на себя» — тихая отмена без мутации
    // (история и карман не пишутся), как и весь драг Т2.
    const current = dragRef.current;
    if (current !== null) {
      const decision = resolveMoveContainerTarget(
        ribbonGeometryOf(gesturePlanRef.current),
        {
          lineId: current.lineId,
          systemOrdinal: current.isTextRow ? null : current.zoneOrdinal,
        },
        pointerViewportYRef.current + scrollYShared.value,
      );
      if (decision !== null && !decision.isNoOp) {
        const applied = dispatchIntent({
          type: 'move-container',
          containerRef: {
            lineId: current.lineId,
            systemOrdinal: current.isTextRow ? null : current.zoneOrdinal,
          },
          targetRef: decision.targetRef,
          targetWidthChars: targetWidthChars,
        });
        // Хаптика успешного drop'а (Т2б §6-S5): Light, только когда мутация
        // реально применена (ADR-0008: Light на захвате и на drop'е) — тихая
        // отмена конвейера (страховки контроллера, отказ runMutation) не
        // вибрирует.
        if (applied) {
          rowDropped();
        }
      }
    }
    stopRibbonDrag();
  }, [stopRibbonDrag, dispatchIntent, targetWidthChars, insertLineVisible, insertLineY]);

  const handleRibbonDragCancel = useCallback(() => {
    // Жест отнят системой: строка возвращается, мутации нет (№36).
    stopRibbonDrag();
  }, [stopRibbonDrag]);

  // Тик автоскролла не переживает размонтирование экрана (cleanup).
  useEffect(() => stopRibbonDrag, [stopRibbonDrag]);

  // Мутация посреди drag'а (ревью этапа 6, находка 2б): вторым пальцем
  // (undo, меню колонки — сами обработчики теперь стабильны, канва жест
  // не пересобирает) строки реиндексируются — захваченные rowIndex/zoneRect
  // устаревают, превью показывает чужой контент. Геометрия drag'а выводится
  // заново по стабильному lineId и порядковому номеру рамки; строку убрали
  // (undo) или её рамки не нашлось — drag останавливается без мутации, как
  // при отмене жеста (Т2: мутаций у драга нет).
  useEffect(() => {
    const current = dragRef.current;
    if (current === null) {
      return;
    }
    const rowIndex = rowIndexForFrameZone(gesturePlan, current.lineId);
    if (rowIndex === -1) {
      stopRibbonDrag();
      return;
    }
    const zoneRect = frameZonesOfRow(gesturePlan, rowIndex)[current.zoneOrdinal]?.rect;
    if (zoneRect === undefined) {
      stopRibbonDrag();
      return;
    }
    if (
      rowIndex === current.rowIndex &&
      zoneRect.xPx === current.zoneRect.xPx &&
      zoneRect.yPx === current.zoneRect.yPx &&
      zoneRect.widthPx === current.zoneRect.widthPx &&
      zoneRect.heightPx === current.zoneRect.heightPx
    ) {
      return;
    }
    const next: RibbonDragState = {
      ...current,
      rowIndex,
      zoneRect,
    };
    dragRef.current = next;
    setDrag(next);
  }, [gesturePlan, stopRibbonDrag]);

  // Жесты строк активны только в правке (№40): в чтении канва получает
  // ribbonDrag === undefined — пан-жест drag'а не собирается вовсе.
  const ribbonDrag: RibbonDragHandlers | undefined = useMemo(
    () =>
      isEdit
        ? {
            onStart: handleRibbonDragStart,
            onMove: handleRibbonDragMove,
            onEnd: handleRibbonDragEnd,
            onCancel: handleRibbonDragCancel,
          }
        : undefined,
    [
      isEdit,
      handleRibbonDragStart,
      handleRibbonDragMove,
      handleRibbonDragEnd,
      handleRibbonDragCancel,
    ],
  );

  // ─── Драг размера текст-строки за ребро рамки (Т2а, этап 7, S7) ────────

  /** Состояние драга размера: зона ребра плана + доля строки на захвате. */
  interface ResizeDragState {
    readonly zone: RowResizeEdgeZone;
    readonly startPoint: HitTestPoint;
    /** Доля длины строки на захвате — из модели; no-op сравнивается с ней. */
    readonly startLength: number;
  }
  const [resizeDrag, setResizeDrag] = useState<ResizeDragState | null>(null);
  // Зеркало драга (приём stateRef): обработчики движения/отпускания читают
  // его из ref — identity колбэков не зависит от коммитов React, канва не
  // пересобирает активный жест посреди драга.
  const resizeDragRef = useRef<ResizeDragState | null>(null);
  // Превью длины (A6): длина живёт в UI-состоянии — модель на конвейере не
  // меняется до отпускания. renderNotebook ниже пере-собирает план по ней,
  // история пишется один раз на отпускании.
  const [resizePreview, setResizePreview] = useState<{ lineId: EntityId; length: number } | null>(
    null,
  );
  const resizePreviewRef = useRef<{ lineId: EntityId; length: number } | null>(null);
  useLayoutEffect(() => {
    resizeDragRef.current = resizeDrag;
    resizePreviewRef.current = resizePreview;
  }, [resizeDrag, resizePreview]);

  /**
   * Доля длины по точке пальца (Т2а S7): драг ОТНОСИТЕЛЬНЫЙ — кромка
   * следует за смещением пальца от точки захвата (палец внутри полосы
   * захвата ±12px не «телепортирует» ребро), дальше — чистый резолвер
   * домена с клампами A8 (минимум, сосед, край документа). neighborLength —
   * из модели через доменный запрос: правило «что считать соседом» —
   * забота домена.
   */
  const resolveResizeShare = useCallback(
    (current: ResizeDragState, point: HitTestPoint): number => {
      const neighbor = textLineNeighborLength(stateRef.current.notebook, current.zone.lineId);
      return resolveTextLineResizeShare({
        edgeXPx: current.zone.xPx + (point.xPx - current.startPoint.xPx),
        lineStartPx: current.zone.startPx,
        bandWidthPx: current.zone.bandWidthPx,
        axisXPx: current.zone.axisPx,
        neighborLength: neighbor === null ? undefined : neighbor,
      });
    },
    [],
  );

  const handleResizeEdgeStart = useCallback((zone: RowResizeEdgeZone, start: HitTestPoint) => {
    if (textDraftRef.current !== null || textEditRef.current !== null) {
      return;
    }
    if (dragRef.current !== null) {
      // Активный drag строки (№36): размер вторым пальцем не начинается.
      return;
    }
    // Доля строки на захвате — из модели (зеркало стейта, 2б): резолвер
    // клампит от неё, no-op на отпускании сравнивается с ней.
    let startLength = 1;
    for (const entry of stateRef.current.notebook.lines) {
      if (entry.kind !== 'text-band') {
        continue;
      }
      const member = entry.lines.find((candidate) => candidate.id === zone.lineId);
      if (member !== undefined) {
        startLength = member.length ?? 1;
        break;
      }
    }
    const next: ResizeDragState = { zone, startPoint: start, startLength };
    // TEMP-DIAG: удалить после диагностики зеркального драга.
    console.log(
      `[resize-diag] START zone=${JSON.stringify({ xPx: zone.xPx, startPx: zone.startPx, bandWidthPx: zone.bandWidthPx, lineId: zone.lineId })} startPoint=${JSON.stringify(start)} startLength=${startLength}`,
    );
    resizeDragRef.current = next;
    setResizeDrag(next);
  }, []);

  const handleResizeEdgeMove = useCallback(
    (point: HitTestPoint) => {
      const current = resizeDragRef.current;
      if (current === null) {
        return;
      }
      const share = resolveResizeShare(current, point);
      const preview = resizePreviewRef.current;
      if (preview !== null && preview.lineId === current.zone.lineId && preview.length === share) {
        return;
      }
      setResizePreview({ lineId: current.zone.lineId, length: share });
    },
    [resolveResizeShare],
  );

  const handleResizeEdgeEnd = useCallback(
    (point: HitTestPoint) => {
      const current = resizeDragRef.current;
      resizeDragRef.current = null;
      setResizeDrag(null);
      setResizePreview(null);
      if (current === null) {
        return;
      }
      const share = resolveResizeShare(current, point);
      // No-op (A6, ADR-0007 решение 3): доля не изменилась — интент не
      // отправляется вовсе, история и карман не пишутся.
      // TEMP-DIAG: удалить после диагностики зеркального драга.
      console.log(
        `[resize-diag] END point=${JSON.stringify(point)} share=${share} startLength=${current.startLength} zoneX=${current.zone.xPx}`,
      );
      if (share === current.startLength) {
        return;
      }
      dispatchIntent({ type: 'resize-text-line', lineId: current.zone.lineId, length: share });
    },
    [dispatchIntent, resolveResizeShare],
  );

  const handleResizeEdgeCancel = useCallback(() => {
    resizeDragRef.current = null;
    setResizeDrag(null);
    setResizePreview(null);
  }, []);

  // Жест размера активен только в правке (№40): в чтении канва получает
  // resizeEdgeDrag === undefined — пан не собирается, план без рёбер.
  const resizeEdgeDrag: ResizeEdgeDragHandlers | undefined = useMemo(
    () =>
      isEdit
        ? {
            onStart: handleResizeEdgeStart,
            onMove: handleResizeEdgeMove,
            onEnd: handleResizeEdgeEnd,
            onCancel: handleResizeEdgeCancel,
          }
        : undefined,
    [
      isEdit,
      handleResizeEdgeStart,
      handleResizeEdgeMove,
      handleResizeEdgeEnd,
      handleResizeEdgeCancel,
    ],
  );

  /**
   * Тетрадь для рендера (A6): с активным превью — модель с пере-собранной
   * длиной строки, БЕЗ мутации на конвейере: resizeTextLine — чистая
   * функция над моделью, история/карман не пишутся. No-op доля (длина не
   * изменилась) возвращает ту же ссылку — план и картинка не перестраиваются.
   * Отказ резолвера (клампы A8) в превью невозможен — доля от того же
   * резолвера; страховка — официальная модель.
   */
  const renderNotebook = useMemo(() => {
    if (resizePreview === null) {
      return state.notebook;
    }
    const result = resizeTextLine(state.notebook, resizePreview.lineId, resizePreview.length);
    return result.ok ? result.value : state.notebook;
  }, [resizePreview, state.notebook]);

  // Превью захваченного контейнера (Т2, №36): срез плана по строке-владельцу
  // → картинка; отсечение до содержимого контейнера делает оверлей (размеры
  // канвы = rect зоны рамки, Group translate(−x, −y)). Строится только пока
  // drag активен.
  const dragPreviewPlan = useMemo(
    () => (drag === null ? null : dragPreviewSliceOfPlan(gesturePlan, drag.rowIndex)),
    [gesturePlan, drag],
  );
  const dragPreviewPicture = useMemo(
    () => (dragPreviewPlan === null ? null : buildNotebookPicture(dragPreviewPlan, fonts)),
    [dragPreviewPlan, fonts],
  );

  // ─── Актуальные данные выделенной цели ────────────────────────────────

  /** Таб-строка выделенной цели, если она ещё существует (undo мог убрать). */
  const selectedTabLine: TabLine | null = useMemo(() => {
    if (panel === null) {
      return null;
    }
    const line = state.notebook.lines.find((l) => l.id === panel.lineId);
    return line !== undefined && line.kind === 'tab' ? line : null;
  }, [panel, state.notebook]);

  const selectedColumn = selectedTabLine?.columns.find((c) => c.id === panel?.columnId) ?? null;
  const selectedCellNote =
    selectedColumn?.notes.find((n) => n.stringIndex === panel?.stringIndex) ?? null;
  const selectedTexts =
    selectedTabLine?.texts.filter((tx) => tx.columnId === panel?.columnId) ?? [];

  // ─── Тапы канвы (№5, №35, №40) ─────────────────────────────────────────

  const handleTap = useCallback(
    // Тап разрешается ровно в цель hit-теста (ячейка/колонка/null, №5, №35) —
    // HitTestResult, не SelectionTarget: диапазон (№36) тапом не начинается.
    (hit: HitTestResult | null) => {
      if (!isEdit) {
        // Чтение (№40): тапы не открывают панели, выделение не меняется.
        return;
      }
      if (dragRef.current !== null) {
        // Активный drag строки (№36; 4-й тур ревью этапа 6, находка 1):
        // тап вторым пальцем (случайное касание, ладонь) посреди переноса
        // или удаления не меняет выделение и не открывает панели.
        return;
      }
      // Любой новый тап в правке закрывает пикер типов строки (№36): и тап
      // по пустому месту (сброс выделения), и тап по цели — пикер не должен
      // переживать новый жест. Сама «+» при этом остаётся доступной (№36):
      // она скрыта только пока открыт сам пикер.
      setPickerVisible(false);
      if (hit === null) {
        setPanel(null);
        dispatch({ type: 'select', selection: null });
        return;
      }
      setPanel({
        kind: hit.kind,
        lineId: hit.lineId,
        columnId: hit.columnId,
        stringIndex: hit.kind === 'cell' ? hit.stringIndex : 0,
      });
      dispatch({
        type: 'select',
        selection:
          hit.kind === 'cell'
            ? {
                kind: 'cell',
                lineId: hit.lineId,
                columnId: hit.columnId,
                stringIndex: hit.stringIndex,
              }
            : { kind: 'column', lineId: hit.lineId, columnId: hit.columnId },
      });
    },
    [],
  );

  // ─── Лонг-тап канвы (№36, №27; захват — Т2) ────────────────────────────

  const handleLongPress = useCallback(
    (event: LongPressEvent) => {
      if (!isEdit) {
        // Чтение (№40): редактирующие жесты ленты неактивны.
        return;
      }
      if (dragRef.current !== null || resizeDragRef.current !== null) {
        // Активный drag захвата (Т2; 4-й тур ревью этапа 6, находка 1) или
        // драг размера ребра (Т2а S7): лонг-тап вторым пальцем посреди
        // живого жеста не открывает модалку поверх него.
        return;
      }
      if (event.frameZone !== null) {
        // Лонг-тап в рамке контейнера (Т2, ревизия 4 — гибрид, решение
        // автора 2026-12-25): жест армит захват на канве и ОТКРЫВАЕТ меню
        // строки, привязанное к рамке. Дальше решает палец: движение за
        // порог прячет меню (если успело открыться) и активирует драг
        // (handleRibbonDragStart — вибрация захвата в момент АКТИВАЦИИ),
        // отпуск без движения оставляет меню открытым. Пикер типов строки
        // новый жест вытесняет (№36). Зона приходит из плана канвы,
        // собранного той же точкой buildFullDrawPlan из той же модели, —
        // валидация не нужна (§5.4).
        setPickerVisible(false);
        setLineMenuFrame({
          kind: 'rowBandFrame',
          lineId: event.frameZone.lineId,
          xPx: event.frameZone.rect.xPx,
          yPx: event.frameZone.rect.yPx,
          widthPx: event.frameZone.rect.widthPx,
          heightPx: event.frameZone.rect.heightPx,
        });
        return;
      }
      if (event.hit !== null) {
        // Лонг-тап по зоне — базис жестов строк (18а ревью ST-5).
        return;
      }
      // Новый жест вытесняет открытый пикер типов строки (№36).
      setPickerVisible(false);
      // Решение 2 (№36): вставка в МЕСТО НАЖАТИЯ — между соседними строками:
      // верхняя половина полосы строки — перед ней, нижняя — после
      // (resolveRibbonInsertPosition); поля документа — края ленты. План —
      // из зеркала (2б): лонг-тап входит в жестовую компанию канвы, его
      // identity не должна зависеть от мутаций.
      setTextDraft({
        kind: 'line',
        initialValue: '',
        position: resolveRibbonInsertPosition(
          ribbonGeometryOf(gesturePlanRef.current),
          event.point.yPx,
        ),
      });
    },
    [isEdit],
  );

  // ─── Меню строки-контейнера (Т2а; вход — лонг-тап в рамке, ревизия 4) ──

  /**
   * Вход в меню строк вернулся в жест (ревизия 4 плана Т2, гибрид, решение
   * автора 2026-12-25): лонг-тап в рамке открывает LineMenu сразу
   * (handleLongPress), движение пальца прячет его и активирует драг, отпуск
   * без движения оставляет меню открытым. Ревизия 3 (2026-12-22) удаляла
   * вход из жеста целиком — гибрид возвращает и меню, и захват одним
   * жестом. Механика меню (состояние, пункты, закрытие) не менялась.
   */

  /**
   * Нажатие пункта меню строки (Т2а): «Выделить» (S2) выделяет текущую строку
   * рамки — единственный путь накопления выделения (лонг-тап всегда открывает
   * меню, правка автора 2026-12-05), — и закрывает меню (решение §3). «Удалить строку»/«Удалить строки (N)» (S3) шлют интент
   * delete-lines по целям чистого резолвера resolveLineMenuDeletion — у
   * таб-систем поведение прежнего delete-line, член полосы уходит с выжившим
   * соседом, набор удаляется одним шагом истории (№26). «Разделить строку»
   * (S5) шлёт интент split-text-line с id строки рамки: отказ домена
   * ('band-full' у строки пары, 'too-short-to-split' у короткой) кладёт
   * предупреждение конвейером, тетрадь и история не тронуты. «Редактировать
   * текст» (S8) открывает модалку с текущим текстом строки; сохранение —
   * интент edit-text-line одним шагом истории. «Объединить строки» (S6)
   * шлёт интент merge-text-lines с набором мульти-выделения (id в порядке
   * модели): критерии слияния валидирует домен — отказ по конкретному
   * признаку ('merge-not-adjacent' / 'merge-not-aligned' /
   * 'merge-length-mismatch' / 'line-not-text', структурное —
   * 'lines-not-mergeable') кладёт предупреждение конвейером. Прочие
   * (неизвестные) пункты — no-op с закрытием.
   */
  const handleLineMenuItemPress = useCallback(
    (itemId: string) => {
      if (itemId === 'select' && lineMenuFrame !== null) {
        dispatch({
          type: 'select',
          selection: addLineToSelection(
            stateRef.current.notebook,
            stateRef.current.selection,
            lineMenuFrame.lineId,
          ),
        });
      } else if (itemId === 'split' && lineMenuFrame !== null) {
        dispatchIntent({ type: 'split-text-line', lineId: lineMenuFrame.lineId });
      } else if (itemId === 'edit-text' && lineMenuFrame !== null) {
        // «Редактировать текст» (Т2а S8): initialValue — текущий текст строки
        // (чистое чтение по зеркалу стейта, 3а); целевой id — id строки-владельца
        // рамки (член полосы). Модалка №27 отдаёт trimmed-текст — пустой после
        // trim не дойдёт до интента (кнопка «Готово» неактивна).
        const initial = textLineTextById(stateRef.current.notebook, lineMenuFrame.lineId);
        if (initial !== null) {
          setTextEdit({ kind: 'line', lineId: lineMenuFrame.lineId, initialValue: initial });
        }
      } else if (itemId === 'merge' && lineMenuFrame !== null) {
        // «Объединить строки» (Т2а S6): цели — набор мульти-выделения в
        // порядке модели (тот же список, что шлёт «Удалить строки (N)»,
        // Т2а S3). Пункт виден только когда выделены все текстовые (состав
        // меню выше); критерии слияния (соседство, одна колонка/длина)
        // валидирует домен — отказ по конкретному признаку кладёт
        // предупреждение конвейером, тетрадь, история и карман не тронуты.
        // Один интент = один шаг истории (№26).
        const selection = stateRef.current.selection;
        if (selection !== null && selection.kind === 'lines') {
          // memberRows (правка «высота = сумма», 2026-12-06): эффективные
          // высоты членов из ЖЕСТОВОГО плана (та же сборка, что у картинки —
          // расхождение исключено, №14): max(перенос контента, minRows).
          // Домен пишет сумму в minRows результата (ревизия №23). Guard:
          // план, построенный старым кодом без поля, не должен ронять меню.
          const counts = gesturePlanRef.current.textRowCountByLine ?? {};
          const memberRows: Record<string, number> = {};
          for (const lineId of selection.lineIds) {
            memberRows[lineId] = counts[lineId] ?? 1;
          }
          dispatchIntent({ type: 'merge-text-lines', lineIds: selection.lineIds, memberRows });
        }
      } else if (lineMenuFrame !== null) {
        const targets = resolveLineMenuDeletion(
          itemId,
          lineMenuFrame.lineId,
          stateRef.current.selection,
        );
        if (targets !== null) {
          dispatchIntent({ type: 'delete-lines', lineIds: targets });
        }
      }
      setLineMenuFrame(null);
    },
    [dispatchIntent, lineMenuFrame],
  );

  const closeLineMenu = useCallback(() => {
    setLineMenuFrame(null);
  }, []);

  /**
   * Состав меню строки по контексту (Т2а): мульти-выделение или вид
   * строки-владельца. Рамка в плане носит lineId ВЛАДЕЛЬЦА: у таб-строки —
   * id строки, у текст-строки — id строки полосы (временная адаптация S4:
   * полоса разворачивается в записи своих строк, рамка — у каждой строки).
   * Поэтому владелец ищется либо среди таб-строк, либо внутри полос.
   *
   * Мульти-выделение (S2, Т2а §2): меню открыто на выделенной строке набора
   * из 2+ строк — «Объединить строки» (только когда выделены все текстовые,
   * решение «все — текст») и «Удалить строки (N)» (синий, последним);
   * заголовок — со счётчиком. Пункты — no-op до шагов S3/S6 (интенты).
   *
   * Одиночное: текст-строка — «Разделить строку»·«Редактировать текст»·
   * «Выделить»·«Удалить строку» (у строки пары — тот же состав, превью Т2а
   * сценарий 2); таб-система — «Выделить»·«Удалить строку». Деструктивный
   * пункт — последним. Пункты — из словаря (№31).
   */
  const lineMenu = useMemo(() => {
    if (lineMenuFrame === null) {
      return null;
    }
    const owner = state.notebook.lines.find(
      (entry) =>
        (entry.kind === 'tab' && entry.id === lineMenuFrame.lineId) ||
        (entry.kind === 'text-band' &&
          entry.lines.some((textLine) => textLine.id === lineMenuFrame.lineId)),
    );
    if (owner === undefined) {
      return null;
    }
    const selection = state.selection;
    if (
      selection !== null &&
      selection.kind === 'lines' &&
      selection.lineIds.length >= 2 &&
      selection.lineIds.includes(lineMenuFrame.lineId)
    ) {
      const allText = selection.lineIds.every(
        (lineId) => ribbonLineKind(state.notebook, lineId) === 'text',
      );
      const items: LineMenuItem[] = [];
      if (allText) {
        items.push({ id: 'merge', label: t('menu.line.merge') });
      }
      items.push({
        id: 'delete-selected',
        label: `${t('menu.line.deleteSelected')} (${String(selection.lineIds.length)})`,
        destructive: true,
      });
      return {
        title: `${t('menu.line.titleSelected')}: ${String(selection.lineIds.length)}`,
        items,
      };
    }
    if (owner.kind === 'text-band') {
      const items: readonly LineMenuItem[] = [
        { id: 'split', label: t('menu.line.split') },
        { id: 'edit-text', label: t('menu.line.editText') },
        { id: 'select', label: t('menu.line.select') },
        { id: 'delete', label: t('menu.line.delete'), destructive: true },
      ];
      return { title: t('menu.line.title'), items };
    }
    const items: readonly LineMenuItem[] = [
      { id: 'select', label: t('menu.line.select') },
      { id: 'delete', label: t('menu.line.delete'), destructive: true },
    ];
    return { title: t('menu.line.titleSystem'), items };
  }, [lineMenuFrame, state.notebook, state.selection]);

  // ─── Drag-выделение вдоль строки (№36, путь 2, «как в тексте») ─────────

  const handleSelectionDragStart = useCallback(
    (hit: HitTestResult) => {
      // В чтении обработчик канве не передаётся вовсе (№40; 4а ревью
      // этапа 6) — распознаватель selection-drag в чтении не собирается.
      // Активный drag строки (5-й тур ревью этапа 6, находка 1а): второй
      // палец посреди переноса/удаления не начинает выделение — то же
      // ограничение одного жеста, что у тапа и лонг-тапа.
      if (dragRef.current !== null) {
        return;
      }
      // Модалка текста уже открыта (2-й тур ревью этапа 6, находка 3а):
      // лонг-тап пустого места открыл модалку, но палец ещё не отпущен и
      // доехал до колонки — Android ставит окно модалки в фокус не
      // мгновенно, и часть жестов доезжает до канвы. Выделение «за
      // модалкой» не начинается: пользователь не увидит внезапно открытое
      // меню колонки с «Удалить выбранное» после закрытия модалки.
      if (textDraftRef.current !== null || textEditRef.current !== null) {
        return;
      }
      // Канва доставляет hit-тест ТОЧКИ КАСАНИЯ; null возможен — drag мог
      // начаться вне зон, выделение тогда не начинается (диапазон живёт
      // только на зонах, текст-строки зон не имеют — №36).
      if (hit === null) {
        return;
      }
      // Жест выделения вытесняет пикер типов строки (№36) и открывает меню
      // колонки на колонке-якоре: точечные действия меню остаются доступными,
      // «Удалить выбранное» появится, когда диапазон выделен (№36).
      setPickerVisible(false);
      rangeAnchorRef.current = hit.columnId;
      setPanel({
        kind: 'column',
        lineId: hit.lineId,
        columnId: hit.columnId,
        stringIndex: 0,
      });
      dispatch({
        type: 'select',
        selection: {
          kind: 'column-range',
          lineId: hit.lineId,
          columnIds: [hit.columnId],
        },
      });
    },
    [isEdit],
  );

  const handleSelectionDragMove = useCallback((hit: HitTestResult | null) => {
    // Активный drag строки (5-й тур ревью этапа 6, находка 1а): движение
    // второго пальца посреди переноса/удаления не расширяет диапазон —
    // симметрично с гейтом Start и с тапом/лонг-тапом.
    if (dragRef.current !== null) {
      return;
    }
    if (hit === null) {
      // Палец сошёл с зон (поля, текст-строки, чужая строка) — диапазон
      // сохраняется прежним (№36: drag вдоль ОДНОЙ строки).
      return;
    }
    // Тот же гейт модалки, что в Start (2-й тур ревью этапа 6, находка
    // 3а): движение пальца при открытой модалке не расширяет прежний
    // диапазон «за модалкой» — даже если жест стартовал до её открытия.
    if (textDraftRef.current !== null || textEditRef.current !== null) {
      return;
    }
    const current = stateRef.current.selection;
    if (current === null || current.kind !== 'column-range') {
      // Жест без начатого диапазона (старт был вне зон) — движения мимо.
      return;
    }
    if (hit.lineId !== current.lineId) {
      return;
    }
    const anchorId = rangeAnchorRef.current;
    if (anchorId === null) {
      return;
    }
    const line = stateRef.current.notebook.lines.find((l) => l.id === current.lineId);
    if (line === undefined || line.kind !== 'tab') {
      return;
    }
    // Диапазон по индексам колонок строки (№36): от якоря до колонки под
    // пальцем, порядок модели — тап-якорь может оказаться правее головы.
    const ids = line.columns.map((column) => column.id);
    const anchorIndex = ids.indexOf(anchorId);
    const headIndex = ids.indexOf(hit.columnId);
    if (anchorIndex < 0 || headIndex < 0) {
      return;
    }
    const [from, to] =
      anchorIndex <= headIndex ? [anchorIndex, headIndex] : [headIndex, anchorIndex];
    const columnIds = ids.slice(from, to + 1);
    if (sameIdList(current.columnIds, columnIds)) {
      return;
    }
    dispatch({
      type: 'select',
      selection: { kind: 'column-range', lineId: current.lineId, columnIds },
    });
  }, []);

  const handleSelectionDragEnd = useCallback(() => {
    // Якорь живёт только пока идёт жест: следующий drag начинает новый
    // диапазон с новой точки касания.
    rangeAnchorRef.current = null;
  }, []);

  // ─── Панель ладов (№21) ────────────────────────────────────────────────

  const handleFret = useCallback(
    (fret: number) => {
      if (panel === null || panel.kind !== 'cell' || selectedTabLine === null) {
        return;
      }
      const lineId = panel.lineId;
      const columnId = panel.columnId;
      const stringIndex = panel.stringIndex;
      dispatchIntent(
        selectedCellNote === null
          ? { type: 'insert-note', lineId, columnId, stringIndex, fret }
          : { type: 'edit-note', lineId, columnId, stringIndex, fret },
      );
    },
    [panel, selectedTabLine, selectedCellNote, dispatchIntent],
  );

  const handleBarline = useCallback(() => {
    if (panel === null || panel.kind !== 'cell') {
      return;
    }
    dispatchIntent({ type: 'set-barline', lineId: panel.lineId, columnId: panel.columnId });
  }, [panel, dispatchIntent]);

  const handleDeleteNote = useCallback(() => {
    if (panel === null || panel.kind !== 'cell') {
      return;
    }
    dispatchIntent({
      type: 'delete-note',
      lineId: panel.lineId,
      columnId: panel.columnId,
      stringIndex: panel.stringIndex,
    });
  }, [panel, dispatchIntent]);

  // ─── Меню колонки (№35) ────────────────────────────────────────────────

  const handleColumnAction = useCallback(
    (
      intent:
        | { type: 'insert-column'; side: 'left' | 'right' }
        | { type: 'clear-column' }
        | { type: 'delete-column' },
    ) => {
      if (panel === null || panel.kind !== 'column') {
        return;
      }
      if (intent.type === 'insert-column') {
        dispatchIntent({
          type: 'insert-column',
          lineId: panel.lineId,
          columnId: panel.columnId,
          side: intent.side,
        });
        return;
      }
      dispatchIntent({ type: intent.type, lineId: panel.lineId, columnId: panel.columnId });
    },
    [panel, dispatchIntent],
  );

  const handleAddText = useCallback(() => {
    if (panel === null || panel.kind !== 'column') {
      return;
    }
    setTextDraft({
      kind: 'column',
      lineId: panel.lineId,
      columnId: panel.columnId,
      initialValue: '',
    });
  }, [panel]);

  // ─── «Удалить выбранное» (№36, путь 2) ─────────────────────────────────

  const handleDeleteSelected = useCallback(() => {
    const selection = stateRef.current.selection;
    if (selection === null || selection.kind !== 'column-range') {
      // Кнопка видна только при выделенном диапазоне (№36) — страховка от
      // гонки «меню отрисовано, выделение уже стёрто санитизацией».
      return;
    }
    const line = stateRef.current.notebook.lines.find((l) => l.id === selection.lineId);
    if (line === undefined || line.kind !== 'tab') {
      return;
    }
    // Решение «вся строка vs диапазон» — чистая функция (2-й тур ревью
    // этапа 6, находка 1а): экран только резолвит цель по id и шлёт
    // готовый интент; обе ветви покрыты тестами resolveDeletionIntent.
    dispatchIntent(resolveDeletionIntent(selection, line));
  }, [dispatchIntent]);

  // ─── «Копировать»/«Заменить» диапазона (ТЗ-7 §Т6, З3 = Т6) ─────────────

  // Кнопки ставит режимное меню (Т5); цель — текущий диапазон (№36):
  // экран только резолвит цель по id и шлёт готовый интент. Содержимое
  // буфера живёт в состоянии редактора (state.clipboard) — его кладёт
  // конвейер на copy-columns и читает на replace-columns; тип-гейтинг
  // «Заменить» держат и меню (columnMenuShowsReplace), и контроллер.
  const handleCopyColumns = useCallback(() => {
    const selection = stateRef.current.selection;
    if (selection === null || selection.kind !== 'column-range') {
      // Кнопка видна только при выделенном диапазоне (Т5) — страховка от
      // гонки «меню отрисовано, выделение уже стёрто санитизацией».
      return;
    }
    dispatchIntent({
      type: 'copy-columns',
      lineId: selection.lineId,
      columnIds: selection.columnIds,
    });
  }, [dispatchIntent]);

  const handleReplaceColumns = useCallback(() => {
    const selection = stateRef.current.selection;
    if (selection === null || selection.kind !== 'column-range') {
      // Та же страховка, что у «Копировать»; замена стирает диапазон —
      // клоны носят свежие id, санитизация гасит выделение (№36).
      return;
    }
    dispatchIntent({
      type: 'replace-columns',
      lineId: selection.lineId,
      columnIds: selection.columnIds,
    });
  }, [dispatchIntent]);

  /** «Править текст» (№27, №35; 6а/2b ревью ST-5): модалка с выбранным текстом. */
  const handleEditColumnText = useCallback(
    (index: number) => {
      if (panel === null || panel.kind !== 'column') {
        return;
      }
      const target = selectedTexts[index];
      if (target === undefined) {
        return;
      }
      setTextEdit({
        kind: 'column',
        lineId: panel.lineId,
        textId: target.id,
        initialValue: target.text,
      });
      setPanel(null);
      dispatch({ type: 'select', selection: null });
    },
    [panel, selectedTexts],
  );

  const handleRemoveBarline = useCallback(() => {
    // «Убрать черту» (№18, №35): очистка колонки-черты снимает черту
    // (модель: clearColumn для barline → clearBarline).
    if (panel === null || panel.kind !== 'column') {
      return;
    }
    dispatchIntent({ type: 'clear-column', lineId: panel.lineId, columnId: panel.columnId });
  }, [panel, dispatchIntent]);

  // ─── Кнопка «+» и выбор типа строки (№36) ─────────────────────────────

  const handlePickTab = useCallback(() => {
    setPickerVisible(false);
    // Ёмкость строки считает экран (№36, №20): минимум колонок полосы на
    // текущую ширину в символах движка (advance моно-шрифта цифр, №32).
    // Цель — та же единая точка, что у расклада канвы
    // (layoutTargetWidthChars, ревизия Т1 этапа 7): от ВНУТРЕННЕЙ ширины
    // документа — за полями documentSidePaddingPx и padPx рамки. Прежний
    // расчёт от полной ширины давал новой строке больше колонок, чем влезает
    // в полосу канвы, — строка сразу переносилась на вторую систему.
    const widthChars = layoutTargetWidthChars(widthPx, advancePx, canvasTheme);
    const capacity = Math.max(1, systemCapacity(widthChars).capacityColumns);
    dispatchIntent({
      type: 'insert-tab-line',
      position: state.notebook.lines.length,
      columnCount: capacity,
    });
  }, [dispatchIntent, state.notebook.lines.length, widthPx, advancePx]);

  const handlePickText = useCallback(() => {
    setPickerVisible(false);
    // Решение 5 (№36): «+» — вставка в КОНЕЦ ленты, как и прежде; место
    // нажатия — только у лонг-тапа пустого места (решение 2).
    setTextDraft({ kind: 'line', initialValue: '', position: state.notebook.lines.length });
  }, [state.notebook.lines.length]);

  // ─── Модалка текста (№27) ──────────────────────────────────────────────

  const handleTextConfirm = useCallback(
    (text: string) => {
      const draft = textDraft;
      setTextDraft(null);
      if (draft === null) {
        return;
      }
      if (draft.kind === 'line') {
        // Позиция черновика (№36): «+» — конец ленты, лонг-тап пустого
        // места — место нажатия; fallback на конец — страховка контракта.
        dispatchIntent({
          type: 'insert-text-line',
          position: draft.position ?? state.notebook.lines.length,
          text,
        });
        return;
      }
      if (draft.lineId !== undefined && draft.columnId !== undefined) {
        // Текст колонки: максимум 3 — 4-й даст предупреждение (№35).
        dispatchIntent({
          type: 'add-column-text',
          lineId: draft.lineId,
          columnId: draft.columnId,
          text,
        });
      }
    },
    [textDraft, dispatchIntent, state.notebook.lines.length],
  );

  /**
   * Подтверждение правки текста (6а — колонки, Т2а S8 — текст-строки):
   * интент по цели правки — edit-column-text сохраняет id текста,
   * edit-text-line сохраняет id строки; оба — один шаг истории (№26).
   */
  const handleTextEditDone = useCallback(
    (text: string) => {
      const edit = textEdit;
      setTextEdit(null);
      if (edit === null) {
        return;
      }
      if (edit.kind === 'column') {
        dispatchIntent({
          type: 'edit-column-text',
          lineId: edit.lineId,
          textId: edit.textId,
          text,
        });
        return;
      }
      dispatchIntent({ type: 'edit-text-line', lineId: edit.lineId, text });
    },
    [textEdit, dispatchIntent],
  );

  // ─── Тулбар (№37) ──────────────────────────────────────────────────────

  const handleUndo = useCallback(() => {
    // Undo/redo вытесняют открытый пикер типов строки (тур-3 ревью ST-5,
    // находка 5а) — как любой новый жест: пикер не переживает тап и лонг-тап,
    // не должен переживать и откат. Черновики не трогаем: модалка перекрывает
    // тулбар, до undo при открытом черновике не добраться.
    setPickerVisible(false);
    dispatchIntent({ type: 'undo' });
  }, [dispatchIntent]);

  const handleRedo = useCallback(() => {
    setPickerVisible(false);
    dispatchIntent({ type: 'redo' });
  }, [dispatchIntent]);

  // ─── Переключатель режимов (№40) ───────────────────────────────────────

  const handleToggleMode = useCallback(() => {
    // 4а ревью ST-5: смена режима чистит локальный UI — панель, пикер и
    // текстовые черновики не «воскресают» при возврате в правку.
    // Drag строк (№36) сюда же: смена режима посреди drag'а — строка
    // возвращается без мутации, тик автоскролла остановлен.
    setPanel(null);
    setPickerVisible(false);
    setTextDraft(null);
    setTextEdit(null);
    // Меню строки (Т2а S1): аффорданс правки — в чтении рамок нет (№40),
    // карточка не переживает смену режима.
    setLineMenuFrame(null);
    stopRibbonDrag();
    dispatch({ type: 'set-mode', mode: isEdit ? 'read' : 'edit' });
  }, [isEdit, stopRibbonDrag]);

  // 3b ревью ST-5: панель живёт только при живой цели. Контроллер санитизирует
  // выделение (undo «вставки» колонки, delete-column из самого меню) — когда
  // выделение стало пустым, локальная панель закрывается следом, а не остаётся
  // висеть над несуществующей колонкой («Колонка не найдена» на каждое
  // действие). Пикер и черновики не трогаем: они с выделением не связаны.
  useEffect(() => {
    if (state.selection === null) {
      setPanel(null);
    }
  }, [state.selection]);

  // 7 ревью ST-5: панель ячейки не остаётся над колонкой, ставшей чертой.
  // «Тактовая черта» из панели ладов делает колонку чертой (№18): ячейка
  // черты всегда пуста, поэтому цифры и повторная черта в панели ячейки
  // только отклоняются (column-is-barline / barline-already-set) — вместо
  // этого панель переключается на меню колонки (№35, «Убрать черту»).
  // useLayoutEffect: панель ладов не должна мигнуть кадром над чертой.
  useLayoutEffect(() => {
    if (panel?.kind === 'cell' && selectedColumn?.kind === 'barline') {
      const { lineId, columnId } = panel;
      setPanel({ kind: 'column', lineId, columnId, stringIndex: 0 });
      // 7а ревью ST-5: канва рисует рамку по выделению — вместе с панелью
      // выделение становится колоночным, иначе над чертой остаётся рамка
      // пустой ячейки при открытом меню колонки.
      dispatch({ type: 'select', selection: { kind: 'column', lineId, columnId } });
    }
  }, [panel, selectedColumn, dispatch]);

  // Выделение канве отдаётся в словаре rendering (SelectionTarget) —
  // типы структурно идентичны application-типу Selection (№19).
  const canvasSelection: SelectionTarget | undefined = state.selection ?? undefined;

  return (
    <View style={styles.screen}>
      {/* Тулбар №37: Сохранить/Закрыть/Отменить/Вернуть/Экспорт PDF.
          До этапов 7–8 Save/Close/PDF показаны отключёнными.
          №40 (приёмка 2026-11-09): Сохранить/Отменить/Вернуть рендерятся
          только в правке; Закрыть и Экспорт PDF — в обоих режимах.
          Контроллер по-прежнему принимает undo/redo-интенты в чтении
          (ADR-0006) — экран их просто не предлагает. */}
      <View style={styles.toolbar} testID="editor-toolbar">
        {isEdit && <ToolButton label={t('toolbar.save')} disabled />}
        <ToolButton label={t('toolbar.close')} disabled />
        {isEdit && (
          <>
            <ToolButton
              label={t('toolbar.undo')}
              disabled={!canUndo(state.history)}
              onPress={handleUndo}
              testID="toolbar-undo"
            />
            <ToolButton
              label={t('toolbar.redo')}
              disabled={!canRedo(state.history)}
              onPress={handleRedo}
              testID="toolbar-redo"
            />
          </>
        )}
        <ToolButton label={t('toolbar.exportPdf')} disabled />
        <View style={styles.modeSwitch}>
          <Pressable
            style={[styles.modeButton, isEdit && styles.modeButtonActive]}
            hitSlop={TOUCH_TARGET_HIT_SLOP}
            disabled={isEdit}
            onPress={handleToggleMode}
            testID="mode-edit"
          >
            <Text style={[styles.modeText, isEdit && styles.modeTextActive]}>{t('mode.edit')}</Text>
          </Pressable>
          <Pressable
            style={[styles.modeButton, !isEdit && styles.modeButtonActive]}
            hitSlop={TOUCH_TARGET_HIT_SLOP}
            disabled={!isEdit}
            onPress={handleToggleMode}
            testID="mode-read"
          >
            <Text style={[styles.modeText, !isEdit && styles.modeTextActive]}>
              {t('mode.read')}
            </Text>
          </Pressable>
        </View>
      </View>

      {/* Предупреждение (№18, №35): код отказа → строка словаря (№31). */}
      {state.warning !== null && (
        <View style={styles.warning} testID="editor-warning">
          <Text style={styles.warningText}>{t(WARNING_KEYS[state.warning.code])}</Text>
        </View>
      )}

      {/* Канва (№23): тап → hit-тест → выделение и панель; лонг-тап —
          пустое место → текст-строка в месте нажатия, рамка → захват
          контейнера (Т2); drag вдоль строки — выделение-диапазон (№36, путь 2).
          Обёртка — вьюпорт скролла: от неё считается автоскролл (Т2б). */}
      <View style={styles.canvasArea} onLayout={handleCanvasAreaLayout}>
        <NotebookCanvas
          // Превью размера (A6): с активным драгом ребра канва рисует модель
          // с пере-собранной длиной — план и картинка перестраиваются по
          // preview, конвейер и история молчат до отпускания.
          notebook={renderNotebook}
          widthPx={widthPx}
          selection={canvasSelection}
          onTap={handleTap}
          onLongPress={handleLongPress}
          // Selection-drag — как ribbonDrag (№40, 4а ревью этапа 6): только
          // в правке — в чтении распознаватель не собирается вовсе.
          onSelectionDragStart={isEdit ? handleSelectionDragStart : undefined}
          onSelectionDragMove={isEdit ? handleSelectionDragMove : undefined}
          onSelectionDragEnd={isEdit ? handleSelectionDragEnd : undefined}
          ribbonDrag={ribbonDrag}
          resizeEdgeDrag={resizeEdgeDrag}
          // Оригинал захваченного контейнера (ТЗ этапа 7 Т3): пока drag
          // активен, канва выбрасывает его из среза окна — в документе
          // только плавающее превью (состояние drag — JS-зеркало shared
          // value жеста; любой отпуск/отмена очищают drag → отрисовка
          // восстанавливается без ре-лейаута).
          hiddenLineId={drag?.lineId ?? null}
          scrollYShared={scrollYShared}
          scrollApiRef={scrollApiRef}
        >
          {/* Оверлей drag'а (Т2, №36): слой документа внутри скролла канвы.
              Пропсы — плоские примитивы (находка 4а): memo сравнивает
              shallow и реально отсекает ре-рендеры экрана. */}
          {drag !== null && (
            <RibbonDragOverlay
              zoneRect={drag.zoneRect}
              widthPx={widthPx}
              picture={dragPreviewPicture}
              previewX={previewX}
              previewY={previewY}
              insertLineY={insertLineY}
              insertLineVisible={insertLineVisible}
            />
          )}
          {/* Меню строки (Т2а S1): карточка-якорь на рамке + скрим 10% в
              слое документа канвы. Интерактивный оверлей (в отличие от
              pointerEvents="none" drag-оверлея): пока меню открыто, оно
              перехватывает касания канвы — тап по скриму закрывает, тап по
              карточке — пункт; скролл ScrollView остаётся живым, карточка
              едет с документом, оставаясь на рамке. */}
          {lineMenu !== null && lineMenuFrame !== null && (
            <LineMenu
              title={lineMenu.title}
              items={lineMenu.items}
              onPressItem={handleLineMenuItemPress}
              onClose={closeLineMenu}
              anchorXPx={lineMenuFrame.xPx}
              anchorYPx={lineMenuFrame.yPx}
              documentWidthPx={widthPx}
              documentHeightPx={gesturePlan.heightPx}
              scrimHeightPx={Math.max(gesturePlan.heightPx, canvasViewportHeightPx ?? 0)}
            />
          )}
        </NotebookCanvas>
      </View>

      {/* Нижние панели — только в правке (№40). */}
      {isEdit && (
        <View>
          {panel?.kind === 'cell' && selectedTabLine !== null && (
            <FretPanel
              cellOccupied={selectedCellNote !== null}
              onFret={handleFret}
              onBarline={handleBarline}
              onDeleteNote={handleDeleteNote}
            />
          )}
          {panel?.kind === 'column' && selectedTabLine !== null && (
            <ColumnMenu
              key={panel.columnId}
              isBarline={selectedColumn?.kind === 'barline'}
              hasTexts={selectedTexts.length > 0}
              texts={selectedTexts.map((tx) => ({ id: tx.id, text: tx.text }))}
              hasRangeSelection={state.selection?.kind === 'column-range'}
              // Режим меню (Т5): диапазон 2+ колонок — режимное меню
              // «Удалить»/«Копировать»/«Заменить»; точечное и диапазон из
              // одной колонки (drag только начался) — прежнее меню.
              mode={resolveColumnMenuMode(state.selection)}
              // Буфер сессии (ТЗ-7 §Т6): «Заменить» видна только с
              // совместимым таб-фрагментом (columnMenuShowsReplace);
              // кладёт его интент copy-columns (З3).
              clipboard={state.clipboard}
              onInsertLeft={() => handleColumnAction({ type: 'insert-column', side: 'left' })}
              onInsertRight={() => handleColumnAction({ type: 'insert-column', side: 'right' })}
              onClear={() => handleColumnAction({ type: 'clear-column' })}
              onDelete={() => handleColumnAction({ type: 'delete-column' })}
              onDeleteSelected={handleDeleteSelected}
              onCopy={handleCopyColumns}
              onReplace={handleReplaceColumns}
              onAddText={handleAddText}
              onEditText={handleEditColumnText}
              onRemoveBarline={handleRemoveBarline}
            />
          )}
          {pickerVisible && <RowTypePicker onPickTab={handlePickTab} onPickText={handlePickText} />}
          {/* «+» — постоянный контроль правки (№36): доступна и при открытой
              панели/меню колонки; скрыта только пока открыт сам пикер. */}
          {pickerVisible === false && (
            <View style={styles.plusRow}>
              <Pressable
                style={styles.plusButton}
                onPress={() => setPickerVisible(true)}
                testID="button-plus"
              >
                <Text style={styles.plusText}>+</Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {/* Модалка монтируется только с активным черновиком (2а ревью ST-5):
          свежий стейт на каждый черновик — ввод текст-строки/текста колонки
          и правка существующего текста (6а/2b: initialValue — выбранный
          текст, edit-column-text сохраняет id текста, №27/№35). */}
      {(textDraft !== null || textEdit !== null) && (
        <TextEntryModal
          visible
          kind={textDraft !== null ? textDraft.kind : textEdit?.kind === 'line' ? 'line' : 'column'}
          initialValue={
            textDraft !== null ? textDraft.initialValue : (textEdit?.initialValue ?? '')
          }
          onConfirm={textDraft !== null ? handleTextConfirm : handleTextEditDone}
          onCancel={textDraft !== null ? () => setTextDraft(null) : () => setTextEdit(null)}
        />
      )}
    </View>
  );
}

/** Кнопка тулбара (№37): активная или отключённая. */
function ToolButton({
  label,
  onPress,
  disabled = false,
  testID,
}: {
  readonly label: string;
  readonly onPress?: () => void;
  readonly disabled?: boolean;
  readonly testID?: string;
}) {
  return (
    <Pressable
      style={[styles.toolButton, disabled && styles.toolButtonDisabled]}
      hitSlop={TOUCH_TARGET_HIT_SLOP}
      disabled={disabled}
      onPress={onPress}
      testID={testID}
    >
      <Text style={[styles.toolButtonText, disabled && styles.toolButtonTextDisabled]}>
        {label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  screen: {
    flex: 1,
    backgroundColor: uiTheme.paper,
    // Edge-to-edge Android 15: приложение рисуется и ПОД статус-баром, поэтому
    // без компенсации верх тулбара №37 (включая текст кнопок) попадает в
    // несистемную мёртвую зону — тапы в верхнюю половину кнопок глотает
    // статус-бар (находка приёмки 2026-11-09: «Отменить/Вернуть работают,
    // только если тап не попадает на текст» — живой низ кнопки).
    paddingTop: StatusBar.currentHeight ?? 0,
    // Тот же edge-to-edge, низ: приложение рисуется и ПОД таскбаром Android 12+
    // (56dp на целевом планшете: зона navigationBarBackground 1488–1600px при
    // плотности 320). Без компенсации нижние контролы правки (№36: «+»,
    // пикер типов строки, панель ладов, меню колонки) уходят целиком под
    // таскбар — визуально «ни в одном режиме нет знака +» (находка приёмки
    // 2026-11-09; тот же дефект значился в смоук-прогоне 26.10 замечанием
    // среды). react-native-safe-area-context в зависимостях нет, поэтому
    // константа — до введения полноценного safe-area-решения.
    paddingBottom: 56,
  },
  toolbar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    paddingHorizontal: 6,
    paddingVertical: 4,
    borderBottomWidth: 1,
    borderBottomColor: uiTheme.textMuted,
    backgroundColor: uiTheme.surface,
  },
  toolButton: {
    borderRadius: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    marginHorizontal: 2,
    backgroundColor: uiTheme.paper,
    borderWidth: 1,
    borderColor: uiTheme.textMuted,
  },
  toolButtonText: {
    fontSize: 13,
    color: uiTheme.text,
  },
  toolButtonDisabled: {
    opacity: 0.4,
  },
  toolButtonTextDisabled: {
    color: uiTheme.textMuted,
  },
  modeSwitch: {
    flexDirection: 'row',
    marginLeft: 'auto',
  },
  modeButton: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 6,
    marginHorizontal: 2,
  },
  modeButtonActive: {
    backgroundColor: uiTheme.accent,
  },
  modeText: {
    fontSize: 13,
    color: uiTheme.textMuted,
  },
  modeTextActive: {
    color: uiTheme.textOnAccent,
    fontWeight: '600',
  },
  warning: {
    backgroundColor: uiTheme.danger,
    paddingVertical: 6,
    paddingHorizontal: 12,
  },
  warningText: {
    color: uiTheme.textOnAccent,
    fontSize: 13,
  },
  canvasArea: {
    flex: 1,
  },
  plusRow: {
    flexDirection: 'row',
    justifyContent: 'flex-start',
    paddingHorizontal: 12,
    paddingVertical: 6,
  },
  plusButton: {
    // 48×48 (радиус 24 — круг): минимальная цель нажатия 48dp (было 40×40).
    width: 48,
    height: 48,
    borderRadius: 24,
    backgroundColor: uiTheme.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
  plusText: {
    color: uiTheme.textOnAccent,
    fontSize: 24,
    lineHeight: 28,
  },
});
