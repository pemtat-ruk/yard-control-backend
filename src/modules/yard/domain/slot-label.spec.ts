import { compareSlotLabels, parseSlotLabel, slotLabel } from './slot-label.js';

describe('slot labels with the lot name', () => {
  it('joins and splits lot and slot, even when the slot has a slash', () => {
    expect(slotLabel('ลานจอดตลาดผักปรุงรส', '14/7')).toBe(
      'ลานจอดตลาดผักปรุงรส · 14/7',
    );
    expect(parseSlotLabel('ลานจอดตลาดผักปรุงรส · 14/7')).toEqual({
      lot: 'ลานจอดตลาดผักปรุงรส',
      code: '14/7',
    });
  });

  it('keeps spaces and numbers in the lot name', () => {
    expect(parseSlotLabel('อาคารจอด 5 · 12')).toEqual({
      lot: 'อาคารจอด 5',
      code: '12',
    });
  });

  it('rejects a code without a lot', () => {
    expect(parseSlotLabel('12')).toBeNull();
    expect(parseSlotLabel('อาคารจอด 5 · ')).toBeNull();
  });

  it('sorts slot numbers as numbers', () => {
    expect(
      ['อาคารจอด 5 · 10', 'อาคารจอด 5 · 2', 'อาคารจอด 5 · 1'].sort(
        compareSlotLabels,
      ),
    ).toEqual(['อาคารจอด 5 · 1', 'อาคารจอด 5 · 2', 'อาคารจอด 5 · 10']);
  });
});
