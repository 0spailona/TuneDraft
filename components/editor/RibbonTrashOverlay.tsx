// Корзина-оверлей drag'а строк (№36, этап 6): приколочена к НИЖНЕМУ краю
// вьюпорта канвы (не скроллится с документом — рендерится поверх
// NotebookCanvas в слое экрана), видима пока drag идёт в режиме 'delete',
// подсвечивается при попадании точки жеста (isRibbonTrashHit считает экран).
// Решение об удалении — delete-line (№36) на drop; восстановление — только
// «Отменить» (№25). Логики нет: попадание решает экран, оверлей рисует.
//
// Слой Entry (R4).

import { memo } from 'react';
import { StyleSheet, Text } from 'react-native';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import type { SharedValue } from 'react-native-reanimated';

import type { RibbonTrashRect } from '../../src/application/editing/ribbon-gestures';
import { uiTheme } from './theme';

export interface RibbonTrashOverlayProps {
  /** Прямоугольник корзины в координатах вьюпорта (считает экран). */
  readonly rect: RibbonTrashRect;
  /** Активна ли корзина: точка drag'а в зоне (shared value, без re-render). */
  readonly active: SharedValue<boolean>;
}

/**
 * Корзина (№36): pointerEvents="none" — hit-зону считает экран по точке
 * жеста (isRibbonTrashHit, вертикаль без ограничения по x), оверлей только
 * рисует. Крест — глиф, не словарная строка (№31): символьные маркеры канвы
 * («+», ✕) вне словаря.
 */
export const RibbonTrashOverlay = memo(function RibbonTrashOverlay({
  rect,
  active,
}: RibbonTrashOverlayProps) {
  const activeStyle = useAnimatedStyle(() => ({
    borderColor: active.value ? uiTheme.danger : uiTheme.textMuted,
    backgroundColor: active.value ? uiTheme.surface : uiTheme.paper,
  }));
  return (
    <Animated.View
      pointerEvents="none"
      style={[
        styles.trash,
        activeStyle,
        { left: rect.xPx, top: rect.yPx, width: rect.widthPx, height: rect.heightPx },
      ]}
    >
      <Text style={styles.cross}>✕</Text>
    </Animated.View>
  );
});

const styles = StyleSheet.create({
  trash: {
    position: 'absolute',
    borderRadius: 8,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  cross: {
    fontSize: 28,
    color: uiTheme.danger,
  },
});
