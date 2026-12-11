import { checkInspectionUndo } from './inspection-undo.js';

const inspectedDateTime = new Date('2026-10-15T08:00:00Z');
const vacated = {
  updateBy: 'YD001',
  inspectionAction: 'NO_ACTION',
  inspectedDateTime,
  otherVehicleLeft: false,
};

describe('undo vehicle left', () => {
  it('lets the same inspector undo shortly after', () => {
    expect(
      checkInspectionUndo(vacated, 'YD001', new Date('2026-10-15T08:05:00Z')),
    ).toBeNull();
  });

  it('lets the inspector undo a warning', () => {
    expect(
      checkInspectionUndo(
        { ...vacated, inspectionAction: 'WARNING' },
        'YD001',
        new Date('2026-10-15T08:05:00Z'),
      ),
    ).toBeNull();
  });

  it('refuses after the other vehicle was recorded as gone', () => {
    expect(
      checkInspectionUndo(
        { ...vacated, otherVehicleLeft: true },
        'YD001',
        new Date('2026-10-15T08:01:00Z'),
      ),
    ).toBe('INSPECTION_UNDO_NOT_ALLOWED');
  });

  it('refuses another inspector', () => {
    expect(
      checkInspectionUndo(vacated, 'YD002', new Date('2026-10-15T08:01:00Z')),
    ).toBe('INSPECTION_UNDO_NOT_ALLOWED');
  });

  it('refuses a fine, a still-parked result and an inspection not done yet', () => {
    const at = new Date('2026-10-15T08:01:00Z');
    expect(
      checkInspectionUndo(
        { ...vacated, inspectionAction: 'FINE' },
        'YD001',
        at,
      ),
    ).toBe('INSPECTION_UNDO_NOT_ALLOWED');
    expect(
      checkInspectionUndo({ ...vacated, inspectionAction: null }, 'YD001', at),
    ).toBe('INSPECTION_UNDO_NOT_ALLOWED');
    expect(
      checkInspectionUndo({ ...vacated, inspectedDateTime: null }, 'YD001', at),
    ).toBe('INSPECTION_UNDO_NOT_ALLOWED');
  });

  it('refuses after the undo window', () => {
    expect(
      checkInspectionUndo(vacated, 'YD001', new Date('2026-10-15T08:11:00Z')),
    ).toBe('INSPECTION_UNDO_EXPIRED');
  });
});
