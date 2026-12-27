// Юнит-тесты обёртки expo-haptics (ADR-0008): три точки тактильного отклика
// drag-жестов ленты — захват строки (Light), арминг корзины (Medium), вход
// в ✕ (Heavy). Нативный модуль подменён jest.mock — сюита не требует
// устройства; EditorScreen (потребитель обёртки) сюда не импортируется:
// цепочка jest остаётся чистой от нативных модулей канвы.

import { ImpactFeedbackStyle, impactAsync } from 'expo-haptics';

import { rowGrabbed, trashArmed, trashEntered } from '../haptics';

jest.mock('expo-haptics', () => ({
  impactAsync: jest.fn(() => Promise.resolve()),
  ImpactFeedbackStyle: {
    Light: 'light',
    Medium: 'medium',
    Heavy: 'heavy',
    Rigid: 'rigid',
    Soft: 'soft',
  },
}));

const impactAsyncMock = jest.mocked(impactAsync);

describe('обёртка expo-haptics (ADR-0008)', () => {
  beforeEach(() => {
    impactAsyncMock.mockClear();
  });

  describe('rowGrabbed — захват строки', () => {
    it('бьёт impactAsync с ImpactFeedbackStyle.Light', () => {
      rowGrabbed();
      expect(impactAsyncMock).toHaveBeenCalledTimes(1);
      expect(impactAsyncMock).toHaveBeenCalledWith(ImpactFeedbackStyle.Light);
    });
  });

  describe('trashArmed — арминг корзины (лонг-тап по ручке)', () => {
    it('бьёт impactAsync с ImpactFeedbackStyle.Medium', () => {
      trashArmed();
      expect(impactAsyncMock).toHaveBeenCalledTimes(1);
      expect(impactAsyncMock).toHaveBeenCalledWith(ImpactFeedbackStyle.Medium);
    });
  });

  describe('trashEntered — вход строки в ✕', () => {
    it('бьёт impactAsync с ImpactFeedbackStyle.Heavy', () => {
      trashEntered();
      expect(impactAsyncMock).toHaveBeenCalledTimes(1);
      expect(impactAsyncMock).toHaveBeenCalledWith(ImpactFeedbackStyle.Heavy);
    });
  });

  describe('контракт fire-and-forget', () => {
    it('возвращает void, а не промис impactAsync (жест не ждёт вибрацию)', () => {
      expect(rowGrabbed()).toBeUndefined();
      expect(trashArmed()).toBeUndefined();
      expect(trashEntered()).toBeUndefined();
    });

    it('один вызов обёртки — один вызов impactAsync', () => {
      rowGrabbed();
      trashArmed();
      trashEntered();
      expect(impactAsyncMock).toHaveBeenCalledTimes(3);
    });
  });
});
