// Плавающий оверлей drag'а строки (№36, этап 6): превью переносимой строки
// (Skia-картинка её среза плана) и линия вставки — слой ДОКУМЕНТА внутри
// скролла канвы (NotebookCanvas children): координаты — px документа, оверлей
// скроллится вместе с бумагой, автоскролл не требует пересчёта позиций.
// Позиции (превью, линия) едут через shared values reanimated — движение
// пальца не пере-рендерит React (№11: 60 fps вне JS-потока).
// Логики нет: решения (позиция drop'а, граница вставки) — resolveRibbonDrop
// (src/application/editing/ribbon-gestures.ts), их считает экран.
//
// Слой Entry (R4): импортирует Infrastructure (skia, план) и reanimated.

import { memo } from 'react';
import { StyleSheet, View } from 'react-native';
import { Canvas, Group, Picture } from '@shopify/react-native-skia';
import type { SkPicture } from '@shopify/react-native-skia';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import type { RibbonDragMode } from '../../src/infrastructure/rendering/NotebookCanvas';
import { uiTheme } from './theme';

/** Что экран знает о захваченной строке — и что оверлей рисует (№36). */
export interface RibbonDragOverlayProps {
  /** Режим drag'а: 'move' — перенос с линией вставки, 'delete' — корзина. */
  readonly mode: RibbonDragMode;
  /** Верх полосы строки в px документа (№28). */
  readonly rowTopPx: number;
  /** Высота полосы строки в px документа (№28). */
  readonly rowHeightPx: number;
  /** Текст-строка — рисуется ручка-полоска (№36: проявляется на захвате). */
  readonly isTextRow: boolean;
  /** Ширина ручки-полоски в px (hit-зона ручки: резерв меток или 48 px, №36/№2). */
  readonly stripWidthPx: number;
  /** Ширина документа (полоса отрисовки, №23). */
  readonly widthPx: number;
  /** Картинка среза плана захваченной строки; null — превью не рисуется. */
  readonly picture: SkPicture | null;
  /** Верх превью в px документа (палец − захват, пишет экран в onMove). */
  readonly previewY: SharedValue<number>;
  /** y линии вставки в px документа (решение resolveRibbonDrop, №36). */
  readonly insertLineY: SharedValue<number>;
  /** Линия вставки видима: move-режим с валидной целью (не промах). */
  readonly insertLineVisible: SharedValue<boolean>;
}

/**
 * Оверлей drag'а (№36): pointerEvents="none" — жесты живут на канве, оверлей
 * только рисует. Превью = Skia-канва высотой полосы строки, внутри группы
 * со сдвигом −rowTopPx: картинка плана в абсолютных координатах документа
 * (№28) переводится в локальные координаты превью.
 *
 * Пропсы — плоские примитивы (2-й тур ревью этапа 6, находка 4а): memo
 * сравнивает их shallow — ре-рендеры экрана (предупреждение, состояние
 * панелей) не перерисовывают оверлей; движение пальца и так живёт в shared
 * values вне React (№11).
 */
export const RibbonDragOverlay = memo(function RibbonDragOverlay({
  mode,
  rowTopPx,
  rowHeightPx,
  isTextRow,
  stripWidthPx,
  widthPx,
  picture,
  previewY,
  insertLineY,
  insertLineVisible,
}: RibbonDragOverlayProps) {
  const previewStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: previewY.value }],
  }));
  const insertLineStyle = useAnimatedStyle(() => ({
    transform: [{ translateY: insertLineY.value }],
    opacity: insertLineVisible.value ? 1 : 0,
  }));
  return (
    <View pointerEvents="none" style={StyleSheet.absoluteFill}>
      {/* Линия вставки (№36): граница между строками, куда встанет перенос. */}
      {mode === 'move' && (
        <Animated.View style={[styles.insertLine, insertLineStyle, { width: widthPx }]} />
      )}
      {/* Плавающее превью строки (№36): полупрозрачная копия строки,
          следующая за пальцем вертикально (перенос строк — только вверх/вниз). */}
      <Animated.View
        style={[styles.preview, previewStyle, { width: widthPx, height: rowHeightPx }]}
      >
        {picture !== null && (
          <Canvas style={{ width: widthPx, height: rowHeightPx }}>
            <Group transform={[{ translateY: -rowTopPx }]}>
              <Picture picture={picture} />
            </Group>
          </Canvas>
        )}
        {/* Ручка-полоска текст-строки (№36): видима только при захвате. */}
        {isTextRow && <View style={[styles.stripBar, { width: stripWidthPx }]} />}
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
    borderColor: uiTheme.accent,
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
  stripBar: {
    position: 'absolute',
    left: 0,
    top: 0,
    bottom: 0,
    backgroundColor: uiTheme.accent,
    opacity: 0.35,
  },
});
