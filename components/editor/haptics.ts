// Обёртка expo-haptics для drag-жестов ленты (этап 6, ADR-0008): три точки
// тактильного отклика в правке — захват строки (Light), арминг корзины —
// лонг-тап по ручке (Medium), вход строки в корзину ✕ — переход
// trashActive false→true (Heavy). Единственная точка зависимости от
// expo-haptics: подмена в тестах и при будущих настройках — здесь.
// В чтении обработчики drag-жестов канве не передаются вовсе (№40) —
// вибраций в чтении нет по построению. Промис impactAsync не awaited:
// отклик пущен и забыт, ошибка вибрации не должна ронять жест
// (ExpoHaptics резолвит и без движка вибрации на устройстве).
//
// Слой Entry (R4).

import * as ExpoHaptics from 'expo-haptics';

/** Захват строки — старт drag'а переноса/удаления (ручка или полоска). */
export function rowGrabbed(): void {
  void ExpoHaptics.impactAsync(ExpoHaptics.ImpactFeedbackStyle.Light);
}

/** Арминг корзины — лонг-тап по ручке строки ставит drag в режим 'delete'. */
export function trashArmed(): void {
  void ExpoHaptics.impactAsync(ExpoHaptics.ImpactFeedbackStyle.Medium);
}

/** Вход строки в корзину ✕ — переход trashActive false→true, один раз. */
export function trashEntered(): void {
  void ExpoHaptics.impactAsync(ExpoHaptics.ImpactFeedbackStyle.Heavy);
}
