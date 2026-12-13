// Меню строки-контейнера (Т2а, этап 7, шаг S1): карточка по дизайн-превью
// (design-preview/t2a-menu/menu.png) — якорь на пунктирной рамке строки
// (rowBandFrame): верх карточки у верха рамки, не влезает по высоте —
// выступает вниз поверх соседних строк со скримом 10%; clamp по краям
// документа; тап вне карточки (скрим) закрывает. Состав пунктов решает
// экран (по контексту: текст-строка/таб-система/мульти-выделение, Т2а);
// здесь — только показ и нажатия. Кнопки по образцу ColumnMenu
// (destructive — синий акцент, удаляющий пункт — последним: порядок
// составляет экран). Рендерится в слое документа канвы (children слот
// NotebookCanvas) — координаты px документа, карточка едет со скроллом,
// оставаясь привязанной к рамке. Пункты из словаря i18n (№31) — на стороне
// экрана; цвета — uiTheme.

import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { LayoutChangeEvent } from 'react-native';

import { uiTheme } from './theme';

/** Пункт меню строки: id — ключ нажатия и testID, label — из словаря (№31). */
export interface LineMenuItem {
  readonly id: string;
  readonly label: string;
  /** Удаляющий пункт — синий акцент (9 ревью ST-5, как в ColumnMenu). */
  readonly destructive?: boolean;
}

export interface LineMenuProps {
  /** Заголовок карточки («Строка»/«Система»/«Выделено: N строк», №31). */
  readonly title: string;
  /** Пункты по контексту; удаляющий (destructive) — последним (Т2а). */
  readonly items: readonly LineMenuItem[];
  /** Нажатие пункта (S1: действия — no-op, экран закрывает меню). */
  readonly onPressItem: (id: string) => void;
  /** Тап вне карточки (по скриму) — закрыть меню. */
  readonly onClose: () => void;
  /** Якорь: левый верхний угол рамки контейнера, px документа (Т2а). */
  readonly anchorXPx: number;
  readonly anchorYPx: number;
  /** Края документа в px — clamp карточки «не выходит за края документа». */
  readonly documentWidthPx: number;
  readonly documentHeightPx: number;
  /**
   * Высота подложки скрима, px документа = высота контейнера канвы
   * (max(высота документа, высота вьюпорта) — та же формула, что у канвы):
   * скрим покрывает и «бумажный хвост» под коротким документом.
   */
  readonly scrimHeightPx: number;
}

/** Отступ карточки от краёв документа при clamp (решение имплементации). */
const MENU_EDGE_MARGIN_PX = 8;

/** Кламп значения в [минимум, максимум] (границы включены). */
function clamp(value: number, minPx: number, maxPx: number): number {
  return Math.min(Math.max(value, minPx), maxPx);
}

/**
 * Позиция карточки (Т2а): якорь — левый верхний угол рамки; clamp по краям
 * документа с полем MENU_EDGE_MARGIN_PX: право/низ — с учётом размера
 * карточки (перелезла край — сдвинулась внутрь), верх/лево — не выше/левее
 * поля. Чистая функция координат — размер приходит измерением onLayout.
 */
export function lineMenuCardPosition(
  anchorXPx: number,
  anchorYPx: number,
  cardWidthPx: number,
  cardHeightPx: number,
  documentWidthPx: number,
  documentHeightPx: number,
): { readonly leftPx: number; readonly topPx: number } {
  const leftPx = clamp(
    anchorXPx,
    MENU_EDGE_MARGIN_PX,
    Math.max(MENU_EDGE_MARGIN_PX, documentWidthPx - MENU_EDGE_MARGIN_PX - cardWidthPx),
  );
  const topPx = clamp(
    anchorYPx,
    MENU_EDGE_MARGIN_PX,
    Math.max(MENU_EDGE_MARGIN_PX, documentHeightPx - MENU_EDGE_MARGIN_PX - cardHeightPx),
  );
  return { leftPx, topPx };
}

/**
 * Карточка меню строки (Т2а, шаг S1 — видимое меню без функций): заголовок и
 * кнопки-строки по образцу ColumnMenu. Карточка абсолютна в слое документа;
 * до первого измерения (onLayout) не видна — позиция клампится размером,
 * один кадр «прыжка» исключён.
 */
export function LineMenu({
  title,
  items,
  onPressItem,
  onClose,
  anchorXPx,
  anchorYPx,
  documentWidthPx,
  documentHeightPx,
  scrimHeightPx,
}: LineMenuProps) {
  // Размер карточки для clamp (ceil: дробные px в style.left/top дают
  // subpixel-размытие пунктира под карточкой).
  const [cardSize, setCardSize] = useState<{ width: number; height: number } | null>(null);
  const handleCardLayout = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    const next = { width: Math.ceil(width), height: Math.ceil(height) };
    // onLayout карточки стабилен (контент не меняется, пока меню открыто) —
    // setState с тем же размером не перерисовывает (сравнение по полям).
    setCardSize((previous) =>
      previous !== null && previous.width === next.width && previous.height === next.height
        ? previous
        : next,
    );
  };
  const position =
    cardSize === null
      ? { leftPx: anchorXPx, topPx: anchorYPx }
      : lineMenuCardPosition(
          anchorXPx,
          anchorYPx,
          cardSize.width,
          cardSize.height,
          documentWidthPx,
          documentHeightPx,
        );
  return (
    <>
      {/* Скрим 10% (Т2а): покрывает контейнер канвы, тап — закрыть меню.
          Живёт в слое документа НАД картинкой: перекрывает жесты канвы —
          меню модально для ленты; прокрутка ScrollView остаётся (жест
          «тап» на скриме не съедает свайп). */}
      <Pressable
        style={[styles.scrim, { width: documentWidthPx, height: scrimHeightPx }]}
        onPress={onClose}
        testID="line-menu-scrim"
      />
      {/* Карточка-якорь на рамке (Т2а): до измерения скрыта (opacity 0). */}
      <View
        style={[
          styles.card,
          { left: position.leftPx, top: position.topPx },
          cardSize === null && styles.cardHiddenUntilMeasured,
        ]}
        onLayout={handleCardLayout}
        testID="line-menu"
      >
        <Text style={styles.title}>{title}</Text>
        {items.map((item) => (
          <Pressable
            key={item.id}
            style={[styles.button, item.destructive === true && styles.buttonDelete]}
            onPress={() => onPressItem(item.id)}
            testID={`line-menu-${item.id}`}
          >
            <Text style={[styles.buttonText, item.destructive === true && styles.buttonTextDelete]}>
              {item.label}
            </Text>
          </Pressable>
        ))}
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  scrim: {
    position: 'absolute',
    left: 0,
    top: 0,
    // 10% затемнение (Т2а) — цвет из uiTheme.
    backgroundColor: uiTheme.scrimLight,
  },
  card: {
    position: 'absolute',
    backgroundColor: uiTheme.paper,
    borderRadius: 12,
    paddingHorizontal: 8,
    paddingVertical: 8,
    // Мягкая тень по превью (iOS-тень + Android elevation).
    shadowColor: uiTheme.text,
    shadowOpacity: 0.15,
    shadowRadius: 8,
    shadowOffset: { width: 0, height: 2 },
    elevation: 4,
  },
  cardHiddenUntilMeasured: {
    opacity: 0,
  },
  title: {
    fontSize: 13,
    color: uiTheme.textMuted,
    marginBottom: 4,
  },
  button: {
    borderRadius: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
    margin: 4,
    backgroundColor: uiTheme.paper,
    borderWidth: 1,
    borderColor: uiTheme.textMuted,
  },
  buttonText: {
    fontSize: 15,
    color: uiTheme.text,
  },
  buttonDelete: {
    // 9 ревью ST-5: всё, что удаляет содержимое, — акцентный синий.
    borderColor: uiTheme.accent,
  },
  buttonTextDelete: {
    color: uiTheme.accent,
  },
});
