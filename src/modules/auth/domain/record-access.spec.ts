import type { Permission, UserType } from './permissions.js';
import { canAccessRecord } from './record-access.js';

const user = (id: string, type: UserType, permissions: Permission[] = []) => ({
  id,
  type,
  permissions,
});
const record = { customerId: 'C00001', createdBy: 'CS001' };

describe('canAccessRecord', () => {
  it('lets a customer open only their own record', () => {
    expect(canAccessRecord(user('C00001', 'BUYER'), record)).toBe(true);
    expect(canAccessRecord(user('C00002', 'BUYER'), record)).toBe(false);
  });

  it('never opens another customer record through a staff permission', () => {
    const other = user('C00002', 'BUYER', ['BOOKING_VIEW']);
    expect(canAccessRecord(other, record, 'BOOKING_VIEW')).toBe(false);
  });

  it('requires the menu permission from staff', () => {
    const inspector = user('YD001', 'EMPLOYEE', ['SLOT_INSPECT']);
    expect(canAccessRecord(inspector, record, 'BOOKING_VIEW')).toBe(false);
    const clerk = user('CS002', 'EMPLOYEE', ['BOOKING_VIEW']);
    expect(canAccessRecord(clerk, record, 'BOOKING_VIEW')).toBe(true);
  });

  it('lets staff open a record they created', () => {
    const creator = user('CS001', 'EMPLOYEE');
    expect(canAccessRecord(creator, record, 'PAYMENT_VIEW')).toBe(true);
  });

  it('matches nobody when the record has no owner', () => {
    expect(canAccessRecord(user('C00001', 'BUYER'), {})).toBe(false);
    expect(canAccessRecord(user('YD001', 'EMPLOYEE'), {})).toBe(false);
  });
});
