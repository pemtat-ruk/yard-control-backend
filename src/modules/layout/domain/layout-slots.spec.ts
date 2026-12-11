import type { LotLayout } from '../../yard/domain/lot-layout.js';
import { layoutSnapshot, rowCodeOf } from './layout-slots.js';

const numeric = (a: string, b: string) =>
  a.localeCompare(b, 'en', { numeric: true });

describe('layout snapshot for a version', () => {
  const layout: LotLayout = {
    rows: [
      {
        kind: 'slots',
        facing: 'UP',
        cells: [{ slot: '3' }, { label: 'ซุ้ม', span: 2 }, { slot: '2' }],
      },
      { kind: 'aisle', label: 'ทางรถ' },
      { kind: 'slots', facing: 'DOWN', cells: [{ slot: '10' }] },
    ],
  };

  it('gives each row of slots a letter and numbers slots across the lot', () => {
    expect(layoutSnapshot(layout, ['2', '3', '10'], numeric)).toEqual({
      slots: [
        { slotCode: '3', rowCode: 'A', rowSequence: 1, slotSequence: 1 },
        { slotCode: '2', rowCode: 'A', rowSequence: 1, slotSequence: 2 },
        { slotCode: '10', rowCode: 'B', rowSequence: 2, slotSequence: 3 },
      ],
      slotsCount: 3,
      rowsCount: 2,
    });
  });

  it('puts slots missing from the drawing in a last row, in number order', () => {
    const snapshot = layoutSnapshot(
      layout,
      ['2', '3', '10', '12', '4'],
      numeric,
    );
    expect(snapshot.slots.slice(3)).toEqual([
      { slotCode: '4', rowCode: 'C', rowSequence: 3, slotSequence: 4 },
      { slotCode: '12', rowCode: 'C', rowSequence: 3, slotSequence: 5 },
    ]);
    expect(snapshot.rowsCount).toBe(3);
  });

  it('skips drawn slots that the lot no longer has', () => {
    const snapshot = layoutSnapshot(layout, ['2', '10'], numeric);
    expect(snapshot.slots.map((slot) => slot.slotCode)).toEqual(['2', '10']);
  });

  it('lists every slot in one row when the lot has no drawing', () => {
    expect(layoutSnapshot(null, ['10', '2'], numeric)).toEqual({
      slots: [
        { slotCode: '2', rowCode: 'A', rowSequence: 1, slotSequence: 1 },
        { slotCode: '10', rowCode: 'A', rowSequence: 1, slotSequence: 2 },
      ],
      slotsCount: 2,
      rowsCount: 1,
    });
  });

  it('is empty for a lot without slots', () => {
    expect(layoutSnapshot(null, [], numeric)).toEqual({
      slots: [],
      slotsCount: 0,
      rowsCount: 0,
    });
  });
});

describe('row letters', () => {
  it('runs A to Z then AA', () => {
    expect([0, 1, 25, 26, 27, 51, 52].map(rowCodeOf)).toEqual([
      'A',
      'B',
      'Z',
      'AA',
      'AB',
      'AZ',
      'BA',
    ]);
  });
});
