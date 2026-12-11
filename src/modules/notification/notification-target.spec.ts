import { describe, expect, it } from 'vitest';
import { targetOf, typeOfNotiType } from './notification-log.js';

describe('targetOf', () => {
  it('opens the booking of booking notifications', () => {
    expect(targetOf('PARKING_EXPIRING', 'BK2026-11-0031', 12n)).toEqual({
      bookingNo: 'BK2026-11-0031',
      fineId: null,
    });
    expect(targetOf('BOOKING_CANCELLED', 'BK2026-11-0002', null)).toEqual({
      bookingNo: 'BK2026-11-0002',
      fineId: null,
    });
  });

  it('opens the fine of a fine notification', () => {
    expect(targetOf('FINE_ISSUED', 'F2026-11-0010', 1004n)).toEqual({
      bookingNo: null,
      fineId: 1004,
    });
  });

  it('opens the booking of an inspector warning and a payment', () => {
    for (const type of ['OVERTIME_WARNING', 'PAYMENT_RECEIVED'] as const) {
      expect(targetOf(type, 'BK2026-12-0014', 77n)).toEqual({
        bookingNo: 'BK2026-12-0014',
        fineId: null,
      });
    }
  });

  it('opens the booking or the fine of money that could not be applied', () => {
    expect(targetOf('PAYMENT_UNMATCHED', 'BK2026-12-0013', null)).toEqual({
      bookingNo: 'BK2026-12-0013',
      fineId: null,
    });
    expect(targetOf('PAYMENT_UNMATCHED', 'F2026-12-0001', 31n)).toEqual({
      bookingNo: null,
      fineId: 31,
    });
  });
});

describe('typeOfNotiType', () => {
  it('maps the SA setting names back to notification types', () => {
    expect(typeOfNotiType('PARKING_END_CUSTOMER')).toBe('PARKING_EXPIRING');
    expect(typeOfNotiType('PARKING_END_INSPECTOR')).toBe('PARKING_OVERTIME');
    expect(typeOfNotiType('FINE_ISSUED')).toBe('FINE_ISSUED');
    expect(typeOfNotiType('PAYMENT_SUCCESS')).toBe('PAYMENT_RECEIVED');
    expect(typeOfNotiType('PAYMENT_UNMATCHED')).toBe('PAYMENT_UNMATCHED');
    expect(typeOfNotiType('OVERTIME_WARNING')).toBe('OVERTIME_WARNING');
    expect(typeOfNotiType('SOMETHING_ELSE')).toBeNull();
  });
});
