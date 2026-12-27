// Обёртка expo-haptics для drag-жестов ленты (этап 6, ADR-0008): точки
// тактильного отклика в правке — захват строки (Light; Т2 ревизия 4 — гибрид:
// лонг-тап в рамке армит захват и открывает меню, вибрация захвата — в
// момент АКТИВАЦИИ драга первым движением) и успешный drop перемещения
// (Light, Т2б §6-S5; сверка
// с ADR-0008 при правке документации — Т7). Старый delete-механизм drag'а
// упразднён Т2 (этап 7): вызовы trashArmed/
// trashEntered удалены из экрана defer'ом (новый механизм удаления —
// отдельное ТЗ, правка ADR-0008 — Т7); экспорт и тесты живут до него.
// Единственная точка зависимости от expo-haptics: подмена в тестах и при
// будущих настройках — здесь. В чтении обработчики drag-жестов канве не
// передаются вовсе (№40) — вибраций в чтении нет по построению. Промис
// impactAsync не awaited: отклик пущен и забыт, ошибка вибрации не должна
// ронять жест (ExpoHaptics резолвит и без движка вибрации на устройстве).
//
// Слой Entry (R4).

import * as ExpoHaptics from 'expo-haptics';

/** Захват контейнера — активация драга движением после лонг-тапа в рамке (Т2, ревизия 4; Light). */
export function rowGrabbed(): void {
  void ExpoHaptics.impactAsync(ExpoHaptics.ImpactFeedbackStyle.Light);
}

/** Успешный drop контейнера — мутация перемещения применена (Т2б; Light). */
export function rowDropped(): void {
  void ExpoHaptics.impactAsync(ExpoHaptics.ImpactFeedbackStyle.Light);
}

/** Арминг корзины старого drag-механизма (Medium) — call sites удалены Т2. */
export function trashArmed(): void {
  void ExpoHaptics.impactAsync(ExpoHaptics.ImpactFeedbackStyle.Medium);
}

/** Вход строки в корзину ✕ старого drag-механизма (Heavy) — удалён Т2. */
export function trashEntered(): void {
  void ExpoHaptics.impactAsync(ExpoHaptics.ImpactFeedbackStyle.Heavy);
}
