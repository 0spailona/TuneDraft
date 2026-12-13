// Словарь строк интерфейса. Русский — базовый язык (№31, КАРТА-ПРОЕКТА).
// Все видимые пользователю строки всегда приходят из словаря — без хардкода.
// Английский добавляется позже как отдельный словарь той же формы.

export const ru = {
  'app.name': 'TuneDraft',
  // №37: редакторская панель всегда содержит Сохранить/Закрыть/
  // Отменить (Undo ↶)/Вернуть (Redo ↷)/Экспорт PDF. Формулировки —
  // по КАРТЕ-ПРОЕКТА №37. Русский — базовый язык (№31).
  'toolbar.save': 'Сохранить',
  'toolbar.close': 'Закрыть',
  'toolbar.undo': 'Отменить',
  'toolbar.redo': 'Вернуть',
  'toolbar.exportPdf': 'Экспорт PDF',
  // №21/№35/№36: нижние панели — меню колонки и панель ладов (этап 5, экран редактора).
  // deleteSelected — этап 6 (№36): «Удалить выбранное» удаляет выделение
  // вдоль строки (такт — каскадом №19, вся строка — deleteLine).
  'menu.column.title': 'Колонка',
  'menu.column.insertLeft': 'Вставить слева',
  'menu.column.insertRight': 'Вставить справа',
  'menu.column.clear': 'Очистить',
  'menu.column.delete': 'Удалить',
  'menu.column.deleteSelected': 'Удалить выбранное',
  'menu.column.addText': 'Добавить текст',
  'menu.column.editText': 'Править текст',
  'menu.column.removeBarline': 'Убрать черту',
  // Меню строки-контейнера (Т2а, этап 7, шаг S1): лонг-тап (≥300 мс) без
  // движения в пунктирной рамке открывает карточку меню; клики пунктов —
  // no-op (шаг S1), закрытие — тап вне карточки. Заголовок — по контексту:
  // текст-строка — «Строка», таб-система — «Система»; состав пунктов тоже по
  // контексту (Т2а): одиночная текст-строка — «Разделить строку»/
  // «Редактировать текст»/«Выделить»/«Удалить строку», таб-система —
  // «Выделить»/«Удалить строку». Мульти-выделение строк приходит шагом S2
  // (выделение строк) — «Объединить строки»/«Удалить строки» + счётчик N
  // дописывается на стороне экрана.
  'menu.line.title': 'Строка',
  'menu.line.titleSystem': 'Система',
  'menu.line.titleSelected': 'Выделено строк',
  'menu.line.split': 'Разделить строку',
  'menu.line.editText': 'Редактировать текст',
  'menu.line.select': 'Выделить',
  'menu.line.delete': 'Удалить строку',
  'menu.line.merge': 'Объединить строки',
  'menu.line.deleteSelected': 'Удалить строки',
  // Панель ладов (№21): сетка 0–24 + кнопки черты и удаления ноты.
  'panel.fret.deleteNote': 'Удалить ноту',
  'panel.fret.barline': 'Тактовая черта',
  // Выбор типа строки (№36): кнопка «+».
  'picker.rowType.title': 'Добавить строку',
  'picker.rowType.tab': 'Таб-строка',
  'picker.rowType.text': 'Текст-строка',
  // Переключатель режимов (№40).
  'mode.edit': 'Править',
  'mode.read': 'Чтение',
  // Модалка ввода текста (№27).
  'modal.text.title.line': 'Текст-строка',
  'modal.text.title.column': 'Текст колонки',
  'modal.text.confirm': 'Готово',
  'modal.text.cancel': 'Отмена',
  // Предупреждения (№18, №24, №35): коды ошибок модели → строки интерфейса.
  'warning.fret-out-of-range': 'Лад вне диапазона 0–24',
  'warning.string-index-out-of-range': 'Струна вне диапазона',
  'warning.line-not-found': 'Строка не найдена',
  'warning.column-not-found': 'Колонка не найдена',
  'warning.note-not-found': 'Нота не найдена',
  'warning.text-not-found': 'Текст не найден',
  'warning.cell-not-empty': 'Ячейка занята нотой',
  'warning.column-is-barline': 'Колонка — тактовая черта',
  'warning.barline-already-set': 'Тактовая черта уже стоит',
  'warning.barline-not-set': 'Тактовой черты нет',
  'warning.barline-column-not-empty': 'В колонке с нотами черту ставить нельзя',
  'warning.column-text-limit': 'Максимум 3 текста на колонку',
  'warning.column-text-too-long': 'Текст колонки длиннее 12 символов',
  'warning.empty-text': 'Текст не может быть пустым',
  'warning.position-out-of-range': 'Недопустимая позиция строки',
  'warning.invalid-notebook': 'Недопустимая тетрадь',
  'warning.line-id-duplicate': 'Такая строка уже есть в ленте',
  'warning.line-not-text': 'Строка — не текст-строка',
  'warning.band-full': 'В полосе уже две строки',
  'warning.too-short-to-split': 'Строка слишком короткая для разделения',
  'warning.lines-not-mergeable': 'Эти строки нельзя объединить',
  'warning.merge-not-adjacent': 'Объединять можно только соседние строки',
  'warning.merge-not-aligned': 'Строки должны быть на одной горизонтали или вертикали',
  'warning.merge-length-mismatch': 'По вертикали объединяются строки одной длины',
  'warning.invalid-length': 'Недопустимая длина строки',
} as const;

export type Dictionary = typeof ru;
export type TranslationKey = keyof Dictionary;
