import { holdUntil, importDepositDueAt, qrExpiresAt } from './deadline.js';

const at = (text: string) => new Date(`${text}+07:00`);

describe('payment deadlines', () => {
  it('holds the slots for 15 minutes, to the whole second', () => {
    expect(holdUntil(at('2026-12-01T10:00:00.750'), 15)).toEqual(
      at('2026-12-01T10:15:00'),
    );
  });

  it('gives each QR 10 minutes, the same as the bank', () => {
    expect(
      qrExpiresAt(at('2026-12-01T10:00:00'), at('2026-12-01T10:15:00')),
    ).toEqual(at('2026-12-01T10:10:00'));
  });

  it('never lets a QR outlive the payment deadline', () => {
    const dueAt = at('2026-12-01T10:15:00');
    expect(qrExpiresAt(at('2026-12-01T10:12:00'), dueAt)).toEqual(dueAt);
  });

  it('asks for the first payment of an imported booking within 1 hour', () => {
    expect(importDepositDueAt(at('2026-12-01T10:00:00'), '2026-12-05')).toEqual(
      at('2026-12-01T11:00:00'),
    );
  });

  it('asks for it before the first day starts', () => {
    expect(importDepositDueAt(at('2026-12-04T23:30:00'), '2026-12-05')).toEqual(
      at('2026-12-05T00:00:00'),
    );
  });
});
