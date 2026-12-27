// Плавающий оверлей захвата контейнера (ТЗ этапа 7 Т2; №36): превью
// захваченного контейнера (Skia-картинка среза плана по строке-владельцу,
// отсечённая до содержимого рамки) — слой ДОКУМЕНТА внутри скролла канвы
// (NotebookCanvas children): координаты — px документа, оверлей скроллится
// вместе с бумагой. Позиции едут через shared values reanimated — движение
// пальца не пере-рендерит React (№11: 60 fps вне JS-потока). Логики нет:
// решения (позиция превью, follow-x/y) считает экран; промах и «drop на
// себя» — тихая отмена (№36; с Т2б drop мутирует — move-container,
// линия вставки — стык-цель drop'а, видима на движении, ADR-0009 §2).
//
// Слой Entry (R4): импортирует Infrastructure (skia, план) и reanimated.

import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Group, Picture } from '@shopify/react-native-skia';
import type { SkPicture } from '@shopify/react-native-skia';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import type { RowFrameZone } from '../../src/infrastructure/rendering/plan';
import { uiTheme } from './theme';

/** Что экран знает о захваченном контейнере — и что оверлей рисует (Т2). */
export interface RibbonDragOverlayProps {
  /** Прямоугольник рамки-контейнера (зона плана): размеры и отсечение превью. */
  readonly zoneRect: RowFrameZone['rect'];
  /** Ширина документа (полоса отрисовки, №23) — ширина линии вставки (Т2б). */
  readonly widthPx: number;
  /** Картинка среза плана строки-владельца; null — превью не рисуется. */
  readonly picture: SkPicture | null;
  /** Левый край превью в px документа (follow-x с клампом, пишет экран). */
  readonly previewX: SharedValue<number>;
  /** Верх превью в px документа (палец − захват, пишет экран в onMove). */
  readonly previewY: SharedValue<number>;
  /** y линии вставки в px документа (решение resolveRibbonDrop — Т2б). */
  readonly insertLineY: SharedValue<number>;
  /** Линия вставки видима: стык-цель drop'а — ведёт резолвер на движении (Т2б). */
  readonly insertLineVisible: SharedValue<boolean>;
}

/**
 * Оверлей drag'а (№36): pointerEvents="none" — жесты живут на канве, оверлей
 * только рисует. Превью = ПУНКТИРНАЯ карточка размеров rect зоны рамки
 * (ревизия 2 — единица драга КОНТЕЙНЕР): Skia-канва размером рамки, внутри
 * группы со сдвигом (−xPx, −yPx) — картинка плана в абсолютных координатах
 * документа (№28) переводится в локальные координаты карточки, контент вне
 * рамки отсекается её размерами (overflow: hidden); у многосистемной
 * таб-строки превью = захваченная система.
 *
 * Пропсы — плоские примитивы (2-й тур ревью этапа 6, находка 4а): memo
 * сравнивает их shallow — ре-рендеры экрана (предупреждение, состояние
 * панелей) не перерисовывают оверлей; движение пальца и так живёт в shared
 * values вне React (№11).
 */
export const RibbonDragOverlay = memo(function RibbonDragOverlay({
  zoneRect,
  widthPx,
  picture,
  previewX,
  previewY,
  insertLineY,
  insertLineVisible,
}: RibbonDragOverlayProps) {
  const previewStyle = useAnimatedStyle(() => ({
    transform: [{ translateX: previewX.value }, { translateY: previewY.value }],
  }));
  const insertLineStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: insertLineY.value }],
    opacity: insertLineVisible.value ? 1 : 0,
  }));
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* Линия вставки (№36): граница между строками, куда встанет перенос.
          В Т2 не видима — включение вместе с мутацией drop (Т2б). */}
      <Animated.View style={[styles.insertLine, insertLineStyle, { width: widthPx }]} />
      {/* Плавающее превью контейнера (Т2): пунктирная карточка (фон paper,
          рамка textMuted), следующая за пальцем по X и Y. */}
      <Animated.View
        style={[
          styles.preview,
          previewStyle,
          { width: zoneRect.widthPx, height: zoneRect.heightPx },
        ]}
      >
        {picture !== null && (
          <Canvas style={{ width: zoneRect.widthPx, height: zoneRect.heightPx }}>
            <Group transform={[{ translateX: -zoneRect.xPx }, { translateY: -zoneRect.yPx }]}>
              <Picture picture={picture} />
            </Group>
          </Canvas>
        )}
      </Animated.View>
    </View>
  );
});

const styles = StyleSheet.create({
  preview: {
    position: 'absolute',
    left: 0,
    top: 0,
    borderRadius: 4,
    overflow: 'hidden',
    borderWidth: 1,
    // TODO: verify — метры пунктира темы канвы (theme.rowFrame.dashPx/gapPx)
    // RN-границе недоступны: карточка рисует СИСТЕМНЫЙ пунктир, шаг штрихов
    // расходится с пунктиром рамок документа (расхождение зафиксировано
    // §5.6 плана Т2, правка ADR — Т7).
    borderStyle: 'dashed',
    borderColor: uiTheme.textMuted,
    backgroundColor: uiTheme.paper,
    opacity: 0.85,
  },
  insertLine: {
    position: 'absolute',
    left: 0,
    top: 0,
    height: 2,
    backgroundColor: uiTheme.accent,
  },
});
