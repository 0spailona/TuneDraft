// Skia-рендер плана отрисовки (этап 4 дорожной карты, КАРТА §3): переводит
// декларативные примитивы плана (plan.ts) в вызовы Skia — императивную запись
// в SkPicture через PictureRecorder (Canvas 2.x декларативен, <Picture> — мост).
// Никакой собственной геометрии (№14): все координаты приходят из плана в px;
// здесь только кисти (цвета/толщины из темы, №32), глифы и текст.
//
// Ключ 𝄢 (№36) — встроенный Skia-путь: в системных шрифтах Android U+1D122
// нет, поэтому глиф строится упрощённым контуром (головка-точка, основной
// штрих-«запятая», две точки F) внутри прямоугольника отступа из плана.
//
// Слой Infrastructure (rendering): импортирует Domain вниз (R1–R3), entry-файлы
// не трогает (R4). Единственный внешний пакет — @shopify/react-native-skia;
// шрифты — системные по семействам темы (№32), без загрузки файлов.
import { PaintStyle, Skia, StrokeCap, matchFont } from '@shopify/react-native-skia';
import type {
  SkCanvas,
  SkFont,
  SkPaint,
  SkPicture,
  SkRRect,
  SkRect,
} from '@shopify/react-native-skia';

import type {
  NotebookDrawPlan,
  SelectionCellFramePrimitive,
  SelectionColumnBandPrimitive,
  SelectionRowBandFramePrimitive,
  TextLineMeasurer,
} from './plan';
import { theme } from './theme';

/** Шрифты рендера тетради: по семействам и кеглям темы (№32). */
export interface NotebookFonts {
  /** Цифры лада: моноширинный, база единицы геометрии (№32, ADR-0004). */
  readonly fretDigits: SkFont;
  /** Тексты колонок: то же моно-семейство меньшим кеглем (№24, №32). */
  readonly columnText: SkFont;
  /** Метки строя у струн: моно-семейство, кегль текстов колонок (№2). */
  readonly tuningLabels: SkFont;
  /** Текст-строки: пропорциональное семейство (№6, №32). */
  readonly textLine: SkFont;
}

/**
 * Шрифты из темы (№32): matchFont по платформенному менеджеру шрифтов
 * подбирает системный typeface семейства. SkFont дорог — потребители берут
 * общий экземпляр через getNotebookFonts (ниже), а не зовут фабрику сами.
 */
export function createNotebookFonts(): NotebookFonts {
  return {
    fretDigits: matchFont({
      fontFamily: theme.fonts.fretDigits.fontFamily,
      fontSize: theme.fonts.fretDigits.fontSize,
    }),
    columnText: matchFont({
      fontFamily: theme.fonts.columnText.fontFamily,
      fontSize: theme.fonts.columnText.fontSize,
    }),
    tuningLabels: matchFont({
      fontFamily: theme.fonts.tuningLabels.fontFamily,
      fontSize: theme.fonts.tuningLabels.fontSize,
    }),
    textLine: matchFont({
      fontFamily: theme.fonts.textLine.fontFamily,
      fontSize: theme.fonts.textLine.fontSize,
    }),
  };
}

/**
 * Общие шрифты рендера — один экземпляр на процесс (тур-3 ревью ST-5,
 * находка 4а): matchFont дорог, и канва (NotebookCanvas) с экраном
 * (EditorScreen) должны мерить advance по одному и тому же шрифту —
 * два независимых замера разъели бы согласованность «ёмкость новой строки
 * ↔ полоса канвы». Ленивая инициализация: matchFont не вызывается до
 * готовности нативного модуля Skia (первый рендер).
 */
let sharedFonts: NotebookFonts | null = null;

export function getNotebookFonts(): NotebookFonts {
  if (sharedFonts === null) {
    sharedFonts = createNotebookFonts();
  }
  return sharedFonts;
}

/** Замер advance кешируется по экземпляру шрифта (4а): метрики константны. */
const advanceByFont = new WeakMap<SkFont, number>();

/**
 * Advance моноширинного шрифта цифр лада в px (№32, ADR-0004): единица
 * геометрии движка, измеряется по метрике глифа «0». Fallback — ширина
 * прямоугольника measureText, если glyph-метрика недоступна. Не положительный
 * результат обоих измерений — дефект платформенного шрифта: единица геометрии
 * не определена, и вся арифметика плана (деление ширины на advance в
 * stripCapacityChars, умножения координат) разъезжается — отказ громко,
 * до построения layout и плана, а не молча искажённой геометрией.
 */
export function measureMonoAdvancePx(font: SkFont): number {
  const cached = advanceByFont.get(font);
  if (cached !== undefined) {
    return cached;
  }
  const advance = font.getGlyphWidths(font.getGlyphIDs('0'))[0];
  let measured = advance;
  if (!(measured > 0)) {
    measured = font.measureText('0').width;
  }
  if (!(measured > 0)) {
    throw new Error(
      `measureMonoAdvancePx: шрифт цифр лада не дал положительный advance ` +
        `(glyph=${advance}, measureText=${measured}) — единица геометрии (№32, ADR-0004) не определена`,
    );
  }
  advanceByFont.set(font, measured);
  return measured;
}

/**
 * Измеритель пропорционального шрифта текст-строк (№6, ADR-0004 п. 4):
 * инъекция в buildNotebookDrawPlan — план считает перенос, платформа меряет.
 */
export function createSkiaTextLineMeasurer(font: SkFont): TextLineMeasurer {
  return {
    measureTextWidthPx: (text: string) => font.measureText(text).width,
  };
}

/** Кисть заливки (№32: цвет из темы, сглаживание включено). */
function fillPaint(color: string): SkPaint {
  const paint = Skia.Paint();
  paint.setColor(Skia.Color(color));
  paint.setAntiAlias(true);
  return paint;
}

/** Кисть обводки (толщины из theme.lineThickness, №32). */
function strokePaint(color: string, width: number): SkPaint {
  const paint = fillPaint(color);
  paint.setStyle(PaintStyle.Stroke);
  paint.setStrokeWidth(width);
  paint.setStrokeCap(StrokeCap.Round);
  return paint;
}

/**
 * Кисть подсветки выделения (№40): акцент темы, полупрозрачная заливка —
 * контент под выделением остаётся читаемым.
 */
function selectionFillPaint(): SkPaint {
  const paint = fillPaint(theme.colors.selection);
  paint.setAlphaf(theme.selectionFillAlpha);
  return paint;
}

/** Обводка рамки выделенной ячейки (№40): акцент темы, толщина из темы. */
function selectionStrokePaint(): SkPaint {
  return strokePaint(theme.colors.selection, theme.lineThickness.selection);
}

/**
 * Заливка подсветки выделенной строки (Т2а S2): акцент темы, 8% —
 * theme.lineSelectionFillAlpha (прозрачнее полос cell/column: строка велика).
 */
function lineSelectionFillPaint(): SkPaint {
  const paint = fillPaint(theme.colors.selection);
  paint.setAlphaf(theme.lineSelectionFillAlpha);
  return paint;
}

/**
 * Accent-пунктир подсветки выделенной строки (Т2а S2): цвет и толщина —
 * выделение (№40), фактура штриха — пунктир рамки полосы (theme.rowFrame,
 * ТЗ этапа 7 Т1): подсветка ложится на рамку-родитель «тем же почерком».
 */
function lineSelectionStrokePaint(): SkPaint {
  const paint = strokePaint(theme.colors.selection, theme.lineThickness.selection);
  paint.setPathEffect(Skia.PathEffect.MakeDash([theme.rowFrame.dashPx, theme.rowFrame.gapPx], 0));
  return paint;
}

/** Прямоугольник px-полосы из плана (Skia-перевод, без своей геометрии, №14). */
function selectionRect(xPx: number, yPx: number, widthPx: number, heightPx: number): SkRect {
  return Skia.XYWHRect(xPx, yPx, widthPx, heightPx);
}

/**
 * Скруглённый прямоугольник рамки строки (правка Т2а): тот же прямоугольник
 * из плана (№14), углы — радиусом theme.rowFrame.radiusPx, единым со
 * скруглениями UI (8 px). Рамка полосы и подсветка выделенной строки
 * рисуются «тем же почерком» — у обеих скруглены углы.
 */
function rowFrameRRect(rect: SkRect): SkRRect {
  return Skia.RRectXY(rect, theme.rowFrame.radiusPx, theme.rowFrame.radiusPx);
}

/** Полоса выделенной колонки (№40, №35): полупрозрачная заливка по границам колонки. */
function drawSelectionColumnBand(
  canvas: SkCanvas,
  band: SelectionColumnBandPrimitive,
  fill: SkPaint,
): void {
  const rect = selectionRect(band.xPx, band.yTopPx, band.widthPx, band.yBottomPx - band.yTopPx);
  canvas.drawRect(rect, fill);
}

/** Рамка выделенной ячейки (№40): заливка плюс обводка по границам ячейки. */
function drawSelectionCellFrame(
  canvas: SkCanvas,
  frame: SelectionCellFramePrimitive,
  fill: SkPaint,
  stroke: SkPaint,
): void {
  const rect = selectionRect(frame.xPx, frame.yPx, frame.widthPx, frame.heightPx);
  canvas.drawRect(rect, fill);
  canvas.drawRect(rect, stroke);
}

/**
 * Подсветка выделенной строки (Т2а S2): заливка 8% плюс accent-пунктир по
 * рамке-родителю (rowBandFrame) — та же геометрия, другой вид.
 */
function drawSelectionRowBandFrame(
  canvas: SkCanvas,
  frame: SelectionRowBandFramePrimitive,
  fill: SkPaint,
  stroke: SkPaint,
): void {
  const rect = rowFrameRRect(selectionRect(frame.xPx, frame.yPx, frame.widthPx, frame.heightPx));
  canvas.drawRRect(rect, fill);
  canvas.drawRRect(rect, stroke);
}

/**
 * Запись плана в SkPicture (№23): фон бумаги, затем каждый примитив — своим
 * способом. Диспетч по kind, координаты — готовые px из плана; единственная
 * привязка текста к базовой линии — вертикальное центрирование по метрикам
 * шрифта (асcent/descent), не геометрия колонок и не перенос (№14).
 */
export function buildNotebookPicture(plan: NotebookDrawPlan, fonts: NotebookFonts): SkPicture {
  const recorder = Skia.PictureRecorder();
  const canvas = recorder.beginRecording();
  canvas.drawColor(Skia.Color(theme.colors.background));

  // Метрики шрифтов константны на шрифте — снимаются один раз на картину, а не
  // на каждый примитив; кисти — общие на картину (толщина ключа выставляется
  // на общую кисть по примитиву); ширины цифр кешируются: ладов ≤ 25 («0»…«24»),
  // строка цифры повторяется на каждой ноте — measureText зовётся не на примитив.
  const digitMetrics = fonts.fretDigits.getMetrics();
  const digitBaselinePx = -(digitMetrics.ascent + digitMetrics.descent) / 2;
  const tuningLabelMetrics = fonts.tuningLabels.getMetrics();
  const tuningLabelBaselinePx = -(tuningLabelMetrics.ascent + tuningLabelMetrics.descent) / 2;
  const columnTextAscentPx = fonts.columnText.getMetrics().ascent;
  const textLineAscentPx = fonts.textLine.getMetrics().ascent;
  const digitWidthCache = new Map<string, number>();
  const tuningLabelWidthCache = new Map<string, number>();

  const stringPaint = strokePaint(theme.colors.ink, theme.lineThickness.string);
  const barlinePaint = strokePaint(theme.colors.barline, theme.lineThickness.barline);
  const digitPaint = fillPaint(theme.colors.ink);
  // Метки строя (№2): приглушённый цвет темы — решение дизайнера (theme.ts).
  const tuningLabelPaint = fillPaint(theme.colors.muted);
  const columnTextPaint = fillPaint(theme.colors.ink);
  const textRowPaint = fillPaint(theme.colors.ink);
  const selectionFillPaintShared = selectionFillPaint();
  const selectionStrokePaintShared = selectionStrokePaint();
  // Пунктирная рамка полосы строки (ТЗ этапа 7 Т1): приглушённый цвет темы и
  // все параметры пунктира — из theme.rowFrame (№32); кисть общая на картину.
  const rowFramePaint = strokePaint(theme.colors.muted, theme.rowFrame.thicknessPx);
  rowFramePaint.setPathEffect(
    Skia.PathEffect.MakeDash([theme.rowFrame.dashPx, theme.rowFrame.gapPx], 0),
  );
  // Подсветка выделенной строки (Т2а S2): кисти общие на картину — как у
  // рамки полосы и полос выделения.
  const lineSelectionFillPaintShared = lineSelectionFillPaint();
  const lineSelectionStrokePaintShared = lineSelectionStrokePaint();

  for (const primitive of plan.primitives) {
    switch (primitive.kind) {
      case 'stringLine':
        canvas.drawLine(
          primitive.xPx,
          primitive.yPx,
          primitive.xPx + primitive.widthPx,
          primitive.yPx,
          stringPaint,
        );
        break;
      case 'tuningLabel': {
        // Текст прижат правым краем к якорю плана (xPx — правый край метки,
        // план ширину текста не измеряет): левый край = якорь − ширина.
        let labelWidthPx = tuningLabelWidthCache.get(primitive.text);
        if (labelWidthPx === undefined) {
          labelWidthPx = fonts.tuningLabels.measureText(primitive.text).width;
          tuningLabelWidthCache.set(primitive.text, labelWidthPx);
        }
        canvas.drawText(
          primitive.text,
          primitive.xPx - labelWidthPx,
          primitive.yPx + tuningLabelBaselinePx,
          tuningLabelPaint,
          fonts.tuningLabels,
        );
        break;
      }
      case 'fretDigit': {
        const text = String(primitive.fret);
        let digitWidthPx = digitWidthCache.get(text);
        if (digitWidthPx === undefined) {
          digitWidthPx = fonts.fretDigits.measureText(text).width;
          digitWidthCache.set(text, digitWidthPx);
        }
        canvas.drawText(
          text,
          primitive.xPx - digitWidthPx / 2,
          primitive.yPx + digitBaselinePx,
          digitPaint,
          fonts.fretDigits,
        );
        break;
      }
      case 'barline':
        canvas.drawLine(
          primitive.xPx,
          primitive.yTopPx,
          primitive.xPx,
          primitive.yBottomPx,
          barlinePaint,
        );
        break;
      case 'columnText':
        canvas.drawText(
          primitive.text,
          primitive.xPx,
          primitive.yPx - columnTextAscentPx,
          columnTextPaint,
          fonts.columnText,
        );
        break;
      case 'textRow':
        canvas.drawText(
          primitive.text,
          primitive.xPx,
          primitive.yPx - textLineAscentPx,
          textRowPaint,
          fonts.textLine,
        );
        break;
      case 'rowBandFrame':
        // Пунктирная рамка полосы строки (ТЗ этапа 7 Т1): вся геометрия — px
        // из плана (№14), порядок отрисовки тоже — план кладёт рамку ПОД
        // контентом своей строки; углы скруглены радиусом темы
        // (theme.rowFrame.radiusPx, правка Т2а — единый радиус 8 px с UI).
        canvas.drawRRect(
          rowFrameRRect(
            selectionRect(primitive.xPx, primitive.yPx, primitive.widthPx, primitive.heightPx),
          ),
          rowFramePaint,
        );
        break;
      case 'selectionColumnBand':
        // Выделение поверх контента (№40): рисуется последним — примитивы
        // выделения план кладёт в конец списка.
        drawSelectionColumnBand(canvas, primitive, selectionFillPaintShared);
        break;
      case 'selectionCellFrame':
        drawSelectionCellFrame(
          canvas,
          primitive,
          selectionFillPaintShared,
          selectionStrokePaintShared,
        );
        break;
      case 'selectionRowBandFrame':
        // Подсветка выделенной строки (Т2а S2): заливка 8% + accent-пунктир
        // поверх контента своей строки (№40 — примитивы выделения последними).
        drawSelectionRowBandFrame(
          canvas,
          primitive,
          lineSelectionFillPaintShared,
          lineSelectionStrokePaintShared,
        );
        break;
      default: {
        // Исчерпывающий диспетч (2-й тур ревью ST-5, находка 10): примитив,
        // добавленный в план этапом 6/8 без обработчика здесь, уронит сборку
        // на never-присваивании — вместо тихо не отрисованного примитива.
        const exhaustiveCheck: never = primitive;
        throw new Error(
          `buildNotebookPicture: неизвестный примитив плана: ${JSON.stringify(exhaustiveCheck)}`,
        );
      }
    }
  }
  return recorder.finishRecordingAsPicture();
}
