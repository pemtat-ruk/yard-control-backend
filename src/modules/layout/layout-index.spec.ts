import { Catalog, LayoutIndex, type RoundSet } from './layout.service.js';

// ลาน 1: ผังแรก 1 พ.ย. (ช่อง 10, 11, 12) แล้วตั้งผังใหม่ 20 พ.ย. (เอา 12 ออก เพิ่ม 13)
// เวอร์ชัน 15 พ.ย. = เปลี่ยนราคาอย่างเดียว ผังและช่องเหมือนเดิม
const index = new LayoutIndex(
  new Map([
    [
      1,
      [
        {
          effectiveFrom: '2026-11-01',
          layoutJson: 'A',
          slotIds: new Set([10, 11, 12]),
        },
        {
          effectiveFrom: '2026-11-15',
          layoutJson: 'A',
          slotIds: new Set([10, 11, 12]),
        },
        {
          effectiveFrom: '2026-11-20',
          layoutJson: 'B',
          slotIds: new Set([10, 11, 13]),
        },
      ],
    ],
  ]),
);

describe('layout of a lot by date', () => {
  it('uses the version in effect on the day', () => {
    expect([...index.slotIdsOn(1, '2026-11-19')]).toEqual([10, 11, 12]);
    expect([...index.slotIdsOn(1, '2026-11-20')]).toEqual([10, 11, 13]);
    expect(index.layoutJsonOn(1, '2026-11-25')).toBe('B');
  });

  it('has no slots before the first version or for an unknown lot', () => {
    expect(index.slotIdsOn(1, '2026-10-31').size).toBe(0);
    expect(index.slotIdsOn(2, '2026-11-20').size).toBe(0);
  });

  it('keeps a slot only when every booked day has it', () => {
    expect(index.hasSlotOnAll(1, 11, ['2026-11-19', '2026-11-20'])).toBe(true);
    expect(index.hasSlotOnAll(1, 12, ['2026-11-19', '2026-11-20'])).toBe(false);
    expect(index.hasSlotOnAll(1, 13, ['2026-11-19', '2026-11-20'])).toBe(false);
  });

  it('lists later layouts that change the map, not price-only versions', () => {
    expect(
      index.upcoming(1, '2026-11-10').map((version) => version.effectiveFrom),
    ).toEqual(['2026-11-20']);
    expect(index.upcoming(1, '2026-11-20')).toEqual([]);
  });
});

describe('round schedule by date', () => {
  const set = (
    roundNo: string,
    effectiveFrom: string,
    firstHour: number,
  ): RoundSet => ({
    roundNo,
    effectiveFrom,
    schedule: { firstHour, roundHours: 4 },
    roundIds: [],
    createdAt: null,
  });
  const catalog = new Catalog(
    [
      set('R1', '2026-01-01', 7),
      set('R2', '2026-12-01', 7),
      set('R3', '2026-12-05', 8),
      set('R4', '2026-12-10', 7),
    ],
    new Map(),
  );

  it('treats a new set with the same times as the same schedule', () => {
    expect(catalog.scheduleStartOn('2026-12-04')).toBe('2026-01-01');
    expect(catalog.scheduleStartOn('2026-12-05')).toBe('2026-12-05');
    // กลับไปเวลาเดิมทีหลัง = คนละช่วงกับตารางแรก
    expect(catalog.scheduleStartOn('2026-12-10')).toBe('2026-12-10');
  });

  it('lists the schedule of the day and the later changes', () => {
    expect(
      catalog
        .schedulesFrom('2026-12-06')
        .map(({ effectiveFrom }) => effectiveFrom),
    ).toEqual(['2026-12-05', '2026-12-10']);
    expect(new Catalog([], new Map()).schedulesFrom('2026-12-06')).toEqual([
      {
        effectiveFrom: '2026-12-06',
        schedule: { firstHour: 7, roundHours: 4 },
      },
    ]);
  });

  it('lists slots of the current and later layouts', () => {
    expect([...index.slotIdsFrom(1, '2026-11-19')]).toEqual([10, 11, 12, 13]);
    expect([...index.slotIdsFrom(1, '2026-11-20')]).toEqual([10, 11, 13]);
  });
});
