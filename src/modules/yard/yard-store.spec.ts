import { controlInEffect, SLOT_OWN_CONTROL, slotFromDb } from './yard-store.js';

describe('slot rows from the database', () => {
  const lot = {
    id: 1,
    code: 'P5',
    name: 'อาคารจอด 5',
    isOpen: true,
    sortOrder: 0,
  };
  const row = {
    parkingSlotId: 7n,
    parkingId: 1n,
    slot: '12',
  };

  it('reads a reserved slot from its status control', () => {
    expect(
      slotFromDb({ ...row, controls: [{ slotStatusCode: 'RESERVED' }] }, lot),
    ).toMatchObject({ id: 7, code: '12', baseStatus: 'RESERVED' });
  });

  it('reads a closed slot from its status control', () => {
    expect(
      slotFromDb({ ...row, controls: [{ slotStatusCode: 'CLOSED' }] }, lot),
    ).toMatchObject({ baseStatus: 'CLOSED' });
  });

  it('treats a slot without a status control in effect as open', () => {
    expect(slotFromDb({ ...row, controls: [] }, lot)).toMatchObject({
      baseStatus: 'OPEN',
    });
  });
});

describe('slot control filters', () => {
  it('keep the end-time condition when they are combined', () => {
    const now = new Date('2026-11-30T03:00:00Z');
    const where = { ...controlInEffect(now), ...SLOT_OWN_CONTROL };
    expect(where.OR).toEqual([
      { endDateTime: null },
      { endDateTime: { gt: now } },
    ]);
    expect(where.AND).toEqual(SLOT_OWN_CONTROL.AND);
  });
});
