import { groupBlacklist, type FineOfCustomer } from './blacklist.js';

const row = (
  customerId: string,
  id: number,
  released = false,
): FineOfCustomer => ({
  customer: { customerId, customerName: customerId, customerType: 'BUYER' },
  fine: {
    id,
    fineNo: `F2026-11-000${id}`,
    bookingNo: null,
    slot: 'อาคารจอด 4 · 1',
    amount: 200,
    createdAt: '2026-11-30T08:00:00.000Z',
    release: released
      ? { by: 'ผู้จัดการ', at: '2026-11-30T09:00:00.000Z', reason: 'ผ่อนผัน' }
      : null,
  },
});

describe('groupBlacklist', () => {
  it('adds up the open fines of each customer', () => {
    const [entry] = groupBlacklist([row('C00001', 1), row('C00001', 2)]);
    expect(entry).toMatchObject({ blocked: true, totalAmount: 400 });
    expect(entry.fines).toHaveLength(2);
  });

  it('keeps a customer blocked until every fine is released', () => {
    const blocked = (rows: FineOfCustomer[]) => groupBlacklist(rows)[0].blocked;
    expect(blocked([row('C00001', 1, true), row('C00001', 2)])).toBe(true);
    expect(blocked([row('C00001', 1, true), row('C00001', 2, true)])).toBe(
      false,
    );
  });

  it('lists blocked customers first', () => {
    const entries = groupBlacklist([row('C00001', 1, true), row('C00002', 2)]);
    expect(entries.map((entry) => entry.customerId)).toEqual([
      'C00002',
      'C00001',
    ]);
  });
});
